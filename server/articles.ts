import { cleanupImages } from "./images";
import { extract } from "../content/extract";
import { fetchRemote } from "./remote";
import type { Article, Progress } from "../shared";
import { priorityJoin } from "./priorities";
import { receipt, unseen } from "./receipts";
import type { LibraryEnv } from "./session";
import { normalizedUrl, publicUrl } from "./url";

// Workers can interrupt waitUntil after 30 seconds.
export const attemptLifetime = 30_000;
const stalled = (cutoff: string) => `(status = 'preparing' AND startedAt <= ${cutoff})`;

export const visibleStatus = (cutoff = "?") => `CASE WHEN ${stalled(cutoff)} THEN 'failed' ELSE status END`;

export async function listArticles({ DB: db, readerId }: LibraryEnv): Promise<Article[]> {
  const { results } = await db.prepare(`
    SELECT id, url, title, archived, upNext, createdAt, minutes, paragraph, progressVersion,
        coalesce(startedAt, 0) AS contentVersion, reader IS NULL AS missingReader, remainingMinutes,
        ${visibleStatus("?2")} AS status
    FROM articles ${priorityJoin} WHERE articles.readerId = ?1 ORDER BY position DESC, articles.rowid DESC
  `).bind(readerId, Date.now() - attemptLifetime).all<Omit<Article, "archived" | "progress"> & {
    archived: number, paragraph: number, progressVersion: number, missingReader: number,
  }>();
  return results.map(({ paragraph, progressVersion, missingReader, remainingMinutes, ...article }) => ({
    ...article, archived: Boolean(article.archived), progress: { paragraph, version: progressVersion },
    ...(article.url && missingReader && { linkOnly: true }),
    ...(remainingMinutes != null && { remainingMinutes }),
  }));
}

export async function saveArticle(
  env: LibraryEnv, input: unknown, ctx: ExecutionContext, device?: { id: string, createdAt: number, opId: string },
) {
  const url = publicUrl(input);
  if (!url) return false;
  const id = device?.id ?? crypto.randomUUID();
  const now = Date.now();
  const createdAt = device?.createdAt ?? now;
  const key = normalizedUrl(url);
  const save = env.DB.prepare(`
    INSERT INTO articles (readerId, id, url, normalizedUrl, createdAt, position)
    SELECT ?1, ?2, ?3, ?4, ?5,
      coalesce(?6, (SELECT max(?7, coalesce(max(position), 0) + 1) FROM articles WHERE readerId = ?1))
    WHERE ${unseen}
      AND NOT EXISTS (SELECT 1 FROM articles WHERE readerId = ?1 AND id = ?2)
      AND NOT EXISTS (SELECT 1 FROM retiredArticles WHERE readerId = ?1 AND id = ?2)
    ON CONFLICT(readerId, normalizedUrl) DO UPDATE SET archived = 0, position = excluded.position
    WHERE articles.archived = 1
  `).bind(env.readerId, id, url.href, key, createdAt, device?.createdAt ?? null, now, device?.opId ?? null);
  if (device) {
    const [, , replay] = await env.DB.batch<{ id: string }>([save, ...receipt(env, device.opId, id, key)]);
    return replay.results[0].id;
  }
  const [, cleanup, attempt] = await env.DB.batch<Attempt>([
    save, ...claimPreparation(env, "normalizedUrl", key),
  ]);
  if (cleanup.meta.changes) ctx.waitUntil(cleanupImages(env));
  const saved = attempt.results[0];
  if (saved) ctx.waitUntil(prepare(env, saved));
  return saved?.id ?? id;
}

export async function saveMetadata(env: LibraryEnv, op: {
  id: string, opId: string, title: string, minutes: number, paragraph: number, remainingMinutes: number | null,
}) {
  const { id, opId, title, minutes, paragraph, remainingMinutes } = op;
  const [, , replay] = await env.DB.batch<{ id: string }>([
    env.DB.prepare(`
      UPDATE articles SET status = 'ready', title = coalesce(nullif(title, ''), ?2), minutes = coalesce(minutes, ?3),
        remainingMinutes = min(coalesce(minutes, ?3), coalesce(remainingMinutes, CASE WHEN paragraph = ?4 THEN ?5 END))
      WHERE readerId = ?1 AND id = ?6 AND url != '' AND reader IS NULL AND ${unseen}
    `).bind(env.readerId, title, minutes, paragraph, paragraph ? remainingMinutes : null, id, opId),
    ...receipt(env, opId, id),
  ]);
  return replay.results[0].id;
}

export function queueImageCleanup({ DB: db, readerId }: LibraryEnv, match: string, ...args: unknown[]) {
  return db.prepare(`
    INSERT OR REPLACE INTO imageCleanup (readerId, id, startedAt, deleteAfter)
    SELECT readerId, id, startedAt, CASE WHEN status = 'preparing' THEN startedAt + ${attemptLifetime} ELSE 0 END
    FROM articles WHERE readerId = ?1 AND startedAt IS NOT NULL AND ${match}
  `).bind(readerId, ...args);
}

type Attempt = { id: string, url: string, startedAt: number };

function claimPreparation(env: LibraryEnv, field: "id" | "normalizedUrl", value: string, opId: string | null = null) {
  const now = Date.now();
  const match = `${field} = ? AND reader IS NULL AND (status = 'failed' OR ${stalled("?")}) AND ${unseen}`;
  const args = [value, now - attemptLifetime, opId];
  return [
    queueImageCleanup(env, match, ...args),
    env.DB.prepare(`
      UPDATE articles SET status = 'preparing', startedAt = max(?2, coalesce(startedAt + 1, 0))
      WHERE readerId = ?1 AND ${match} RETURNING id, url, startedAt
    `).bind(env.readerId, now, ...args),
  ];
}

export async function retryArticle(env: LibraryEnv, id: string, ctx: ExecutionContext, opId: string | null = null) {
  const [cleanup, retry, , replay] = await env.DB.batch<Attempt>([
    ...claimPreparation(env, "id", id, opId),
    ...opId ? receipt(env, opId, id) : [],
  ]);
  if (cleanup.meta.changes) ctx.waitUntil(cleanupImages(env));
  const attempt = retry.results[0];
  if (attempt) ctx.waitUntil(prepare(env, attempt));
  return replay?.results[0].id ?? attempt?.id ?? false;
}

export async function readArticle({ DB: db, readerId }: LibraryEnv, id: string) {
  const row = await db.prepare(`
    SELECT reader, paragraph, progressVersion AS version FROM articles
    WHERE readerId = ? AND id = ? AND status = 'ready' AND reader IS NOT NULL
  `).bind(readerId, id).first<Progress & { reader: string }>();
  if (!row) return null;
  const { reader, ...progress } = row;
  return { images: [], ...JSON.parse(reader), progress };
}

async function prepare({ DB: db, readerId }: LibraryEnv, { id, url, startedAt }: Attempt) {
  const match = "readerId = ? AND id = ? AND startedAt = ? AND status = 'preparing' AND reader IS NULL";
  try {
    const { title, minutes } = await extract(url, fetchRemote);
    await db.prepare(`
      UPDATE articles SET status = 'ready', title = coalesce(nullif(title, ''), ?1), minutes = coalesce(minutes, ?2),
        remainingMinutes = min(remainingMinutes, coalesce(minutes, ?2))
      WHERE ${match}
    `).bind(title, minutes, readerId, id, startedAt).run();
  } catch {
    await db.prepare(`UPDATE articles SET status = 'failed' WHERE ${match}`).bind(readerId, id, startedAt).run();
  }
}
