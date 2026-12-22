import { z } from "zod";
import { cloudImagePath, imageBudget, maxImageBytes } from "../content/images";
import { maxReadingBytes } from "../content/text";
import { sanitizeReading } from "../content/markup";
import { articleSchema, imagePathSchema, readingSchema } from "../content/portable";
import { attemptLifetime, queueImageCleanup, readArticle, visibleStatus } from "./articles";
import { duration, remainingMinutes } from "./reading-time";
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
  title: articleSchema.shape.title.optional(),
  minutes: duration.optional(),
  remainingMinutes: duration.nullish(),
}).refine(({ title, minutes }) => (title === undefined) === (minutes === undefined));

const transfer = z.strictObject({
  opId: z.uuid(),
  article: articleSchema.safeExtend({ minutes: duration.nullable(), remainingMinutes: duration.nullish() }),
  replace: reviewed.optional(),
  reading: readingSchema.nullable(),
  images: z.record(imagePathSchema, z.strictObject({
    type: z.string(), data: z.base64().max(Math.ceil(maxImageBytes / 3) * 4),
  })),
});

function prepare({ article, reading, images, replace }: z.infer<typeof transfer>) {
  const count = Object.keys(images).length;
  if (article.url) return !reading && !replace && !count ? [] : undefined;
  if (!reading || replace?.url || count !== reading.images.length) return;
  const media = [];
  const accept = imageBudget();
  if (!sanitizeReading(reading, article.url)) return;
  for (const path of reading.images) {
    if (!images[path]) return;
    const { type, data } = images[path];
    const bytes = Buffer.from(data, "base64");
    if (!accept(type, bytes)) return;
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

function linkEstimate(paragraph: number, estimate?: number | null, minutes?: number | null) {
  if (!paragraph || !estimate) return null;
  return Math.min(estimate, minutes ?? estimate);
}

function writeArticle(
  db: D1Database, { opId, article, reading, replace }: z.infer<typeof transfer>, version: number, reader: string | null,
) {
  const key = article.url ? normalizedUrl(new URL(article.url)) : "text:" + article.id;
  const { title, archived, progress, minutes } = article;
  const remaining = reading ? remainingMinutes(reading.html, progress.paragraph)
    : linkEstimate(progress.paragraph, article.remainingMinutes, minutes);
  const status = minutes ? "ready" : "failed";
  const guard = `? NOT IN (SELECT id FROM retiredArticles) AND ${unseen}`;
  if (!replace) {
    return [db.prepare(`
      INSERT OR IGNORE INTO articles (id, url, normalizedUrl, title, createdAt, position, archived, status,
        startedAt, minutes, reader, paragraph, progressVersion, remainingMinutes)
      SELECT ?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ${guard}
    `).bind(article.id, article.url, key, title, article.createdAt, archived, status,
      version, minutes, reader, progress.paragraph, progress.version, remaining, article.id, opId)];
  }

  const match = `url = '' AND id = ? AND normalizedUrl = ? AND archived = ? AND coalesce(startedAt, 0) = ?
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

async function mergeMetadata(db: D1Database, request: z.infer<typeof metadata>, replay: D1PreparedStatement) {
  const { merge, archived, paragraph, opId, title, minutes, remainingMinutes: estimate } = request;
  const { id, progress } = merge;
  if (paragraph < progress.paragraph) return "invalid";
  const advance = paragraph > progress.paragraph;
  const reading = advance && await readArticle(db, id);
  const remaining = reading ? remainingMinutes(reading.html, paragraph) : linkEstimate(paragraph, estimate, merge.minutes ?? minutes);
  const match = `id = ? AND url = ? AND minutes IS ? AND coalesce(startedAt, 0) = ? AND archived = ? AND paragraph = ?
    AND progressVersion = ? AND ${visibleStatus} = ? AND ${unseen}`;
  const args = [id, merge.url, merge.minutes, merge.contentVersion, merge.archived, progress.paragraph, progress.version,
    Date.now() - attemptLifetime, merge.status, opId];
  const results = await db.batch<{ id: string }>([
    ...archived ? [removePriority(db, match).bind(id, ...args)] : [],
    db.prepare(`
      UPDATE articles SET archived = ?1, paragraph = ?2, progressVersion = progressVersion + ?3,
        title = CASE WHEN reader IS NULL AND title = '' THEN coalesce(?4, title) ELSE title END,
        minutes = coalesce(minutes, ?5), status = CASE WHEN ?5 IS NOT NULL THEN 'ready' ELSE status END,
        remainingMinutes = CASE
          WHEN ?3 THEN ?6
          WHEN reader IS NOT NULL THEN remainingMinutes
          WHEN minutes IS NULL AND remainingMinutes > ?5 THEN ?5
          ELSE coalesce(remainingMinutes, ?6) END
      WHERE ${match}
    `).bind(archived, paragraph, Number(advance), title ?? null, minutes ?? null, remaining, ...args),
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
      const paths = reading.images.map((_, i) => cloudImagePath(prefix + i));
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
