import { z } from "zod";
import { maxImageBytes, maxTotalBytes, validImage } from "../content/images";
import { hasArticleText, maxReadingBytes } from "../content/text";
import { sanitizeCopy } from "../content/markup";
import { articleSchema, imagePathSchema, readingSchema } from "../content/portable";
import { attemptLifetime, queueImageCleanup, readArticle, visibleStatus } from "./articles";
import { remainingMinutes } from "./reading-time";
import { removePriority } from "./priorities";
import { cleanupImages } from "./images";
import { unseen } from "./receipts";
import { normalizedUrl } from "./url";

const reviewed = articleSchema.safeExtend({ contentVersion: z.int().nonnegative() });
const metadata = z.strictObject({
  opId: z.uuid(),
  merge: reviewed,
  paragraph: z.int().nonnegative(),
  archived: z.boolean(),
});

const transfer = z.strictObject({
  opId: z.uuid(),
  article: articleSchema,
  replace: reviewed.optional(),
  reading: readingSchema.nullable(),
  images: z.record(imagePathSchema, z.strictObject({
    type: z.string(), data: z.base64().max(Math.ceil(maxImageBytes / 3) * 4),
  })),
});

function prepare({ article, reading, images }: z.infer<typeof transfer>) {
  if ((article.status === "ready") !== !!reading) return;
  if (Object.keys(images).length !== (reading?.images.length ?? 0)) return;
  if (!reading) return [];
  const media = [];
  let remaining = maxTotalBytes;
  reading.html = sanitizeCopy(reading.html, reading.images, article.url);
  if (!hasArticleText(reading.html)) return;
  for (const path of reading.images) {
    if (!images[path] || !reading.html.includes(`<img src="${path}"`)) return;
    const { type, data } = images[path];
    const bytes = Buffer.from(data, "base64");
    if (!validImage(type, bytes) || bytes.length > remaining) return;
    remaining -= bytes.length;
    media.push({ type, bytes });
  }
  return media;
}

async function reserve(db: D1Database, id: string) {
  // Stage outside the millisecond range of publisher downloads, with cleanup even after an interrupted upload.
  const row = await db.prepare(`
    INSERT INTO imageCleanup (id, startedAt, deleteAfter)
    SELECT ?1, max(?2, coalesce(max(startedAt) + 1, 0),
      coalesce((SELECT startedAt + 1 FROM articles WHERE id = ?1), 0)), ?3
    FROM imageCleanup WHERE id = ?1 RETURNING startedAt
  `).bind(id, Date.now() * 1000, Date.now() + 300_000).first<{ startedAt: number }>();
  return row!.startedAt;
}

function writeArticle(
  db: D1Database, { opId, article, reading, replace }: z.infer<typeof transfer>, version: number, reader: string | null,
) {
  const key = article.url ? normalizedUrl(new URL(article.url)) : "text:" + article.id;
  const { title, archived, progress, minutes } = article;
  const remaining = reading ? remainingMinutes(reading.html, progress.paragraph) : null;
  const status = reader ? "ready" : "failed";
  const guard = `? NOT IN (SELECT id FROM retiredArticles) AND ${unseen}`;
  if (!replace) {
    return [db.prepare(`
      INSERT OR IGNORE INTO articles (id, url, normalizedUrl, title, createdAt, position, archived, status,
        startedAt, minutes, reader, paragraph, progressVersion, remainingMinutes)
      SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ${guard}
    `).bind(article.id, article.url, key, title, article.createdAt, archived, status,
      version, minutes, reader, progress.paragraph, progress.version, remaining, article.id, opId)];
  }

  const match = `id = ? AND normalizedUrl = ? AND archived = ? AND coalesce(startedAt, 0) = ?
    AND progressVersion = ? AND ${visibleStatus} = ?
    AND NOT EXISTS (SELECT 1 FROM articles WHERE id = ? AND id != ?) AND ${guard}`;
  const args = [replace.id, key, replace.archived, replace.contentVersion, replace.progress.version,
    Date.now() - attemptLifetime, replace.status, article.id, replace.id, article.id, opId];
  return [
    queueImageCleanup(db, match).bind(...args),
    ...archived ? [removePriority(db, match).bind(replace.id, ...args)] : [],
    db.prepare(`
      UPDATE articles SET title = ?, archived = ?, status = ?, startedAt = ?, minutes = ?, reader = ?,
        paragraph = ?, remainingMinutes = ?, progressVersion = progressVersion + 1, rewindBase = progressVersion + 1, rewindFrom = -1
      WHERE ${match}
    `).bind(title, archived, status, version, minutes, reader, progress.paragraph, remaining, ...args),
  ];
}

async function mergeMetadata(db: D1Database, { merge, archived, paragraph, opId }: z.infer<typeof metadata>, replay: D1PreparedStatement) {
  const { id, progress } = merge;
  if (paragraph < progress.paragraph || (paragraph !== progress.paragraph && merge.status !== "ready")) return "invalid";
  const advance = paragraph > progress.paragraph;
  const reading = advance && await readArticle(db, id);
  const match = `id = ? AND coalesce(startedAt, 0) = ? AND archived = ? AND paragraph = ?
    AND progressVersion = ? AND ${visibleStatus} = ? AND ${unseen}`;
  const args = [id, merge.contentVersion, merge.archived, progress.paragraph, progress.version,
    Date.now() - attemptLifetime, merge.status, opId];
  const results = await db.batch<{ id: string }>([
    ...archived ? [removePriority(db, match).bind(id, ...args)] : [],
    db.prepare(`
      UPDATE articles SET archived = ?, paragraph = ?, progressVersion = progressVersion + ?,
        remainingMinutes = CASE WHEN ? THEN ? ELSE remainingMinutes END
      WHERE ${match}
    `).bind(archived, paragraph, Number(advance), advance, reading ? remainingMinutes(reading.html, paragraph) : null, ...args),
    db.prepare("INSERT INTO syncReceipts (opId, id) SELECT ?, ? WHERE changes() = 1").bind(opId, id),
    replay,
  ]);
  return results.at(-1)!.results[0]?.id ?? "conflict";
}

export async function importArticle(env: Env, body: unknown) {
  const request = z.union([transfer, metadata]).safeParse(body);
  if (!request.success) return "invalid";
  const { DB: db } = env;
  const { opId } = request.data;
  const replay = db.prepare("SELECT id FROM syncReceipts WHERE opId = ?").bind(opId);
  const previous = await replay.first<string>("id");
  if (previous) return previous;
  if ("merge" in request.data) return mergeMetadata(db, request.data, replay);
  const { article, reading, replace } = request.data;
  const media = prepare(request.data);
  if (!media) return "invalid";

  const id = replace?.id ?? article.id;
  const now = Date.now();
  const version = media.length ? await reserve(db, id) : now === replace?.contentVersion ? now + 1 : now;
  let published = false;
  try {
    const prefix = `${id}/${version}/`;
    let reader = null;
    if (reading) {
      const paths = reading.images.map((_, i) => "/api/media/" + prefix + i);
      const html = reading.html.replace(/<img src="([^"]+)"/g, (_, path) =>
        `<img src="${paths[reading.images.indexOf(path)]}"`
      );
      reader = JSON.stringify({ ...reading, html, images: paths });
      if (new TextEncoder().encode(reader).length > maxReadingBytes) return "invalid";
    }
    for (const [index, { bytes, type }] of media.entries()) {
      await env.MEDIA.put(prefix + index, bytes, { httpMetadata: { contentType: type } });
    }
    const writes = writeArticle(db, request.data, version, reader);
    const results = await db.batch<{ id: string }>([
      ...writes,
      db.prepare("INSERT INTO syncReceipts (opId, id) SELECT ?, ? WHERE changes() = 1").bind(opId, id),
      replay,
      db.prepare(`
        DELETE FROM imageCleanup WHERE id = ?1 AND startedAt = ?2
          AND EXISTS (SELECT 1 FROM articles WHERE id = ?1 AND startedAt = ?2)
      `).bind(id, version),
    ]);
    published = results[writes.length - 1].meta.changes === 1;
    if (published && replace) await cleanupImages(env);
    return results[writes.length + 1].results[0]?.id ?? "conflict";
  } finally {
    if (!published && media.length) {
      await db.prepare("UPDATE imageCleanup SET deleteAfter = 0 WHERE id = ? AND startedAt = ?").bind(id, version).run();
      await cleanupImages(env);
    }
  }
}
