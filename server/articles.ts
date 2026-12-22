import { cleanupImages } from "./images";
import { extract } from "../content/extract";
import { fetchRemote } from "./remote";
import type { Article, Progress } from "../shared";
import { priorityJoin } from "./priorities";
import { receipt, unseen } from "./receipts";
import { normalizedUrl, publicUrl } from "./url";

// Workers can interrupt waitUntil after 30 seconds.
export const attemptLifetime = 30_000;
const stalled = "(status = 'preparing' AND startedAt <= ?)";

export const visibleStatus = `CASE WHEN ${stalled} THEN 'failed' ELSE status END`;

export async function listArticles(db: D1Database): Promise<Article[]> {
  const { results } = await db.prepare(`
    SELECT id, url, title, archived, upNext, createdAt, minutes, paragraph, progressVersion,
        coalesce(startedAt, 0) AS contentVersion, reader IS NULL AS missingReader, remainingMinutes,
        ${visibleStatus} AS status
    FROM articles ${priorityJoin} ORDER BY position DESC, articles.rowid DESC
  `).bind(Date.now() - attemptLifetime).all<Omit<Article, "archived" | "progress"> & {
    archived: number, paragraph: number, progressVersion: number, missingReader: number,
  }>();
  return results.map(({ paragraph, progressVersion, missingReader, remainingMinutes, ...article }) => ({
    ...article, archived: Boolean(article.archived), progress: { paragraph, version: progressVersion },
    ...(article.url && missingReader && { linkOnly: true }),
    ...(remainingMinutes != null && { remainingMinutes }),
  }));
}

export async function saveArticle(
  env: Env, input: unknown, ctx: ExecutionContext, device?: { id: string, createdAt: number, opId: string },
) {
  const url = publicUrl(input);
  if (!url) return false;
  const id = device?.id ?? crypto.randomUUID();
  const startedAt = Date.now();
  const createdAt = device?.createdAt ?? startedAt;
  const key = normalizedUrl(url);
  const save = env.DB.prepare(`
    INSERT INTO articles (id, url, normalizedUrl, createdAt, status, startedAt, position)
    SELECT ?, ?, ?, ?, ?, ?, coalesce(?, (SELECT max(?, coalesce(max(position), 0) + 1) FROM articles))
    WHERE ${unseen} AND ? NOT IN (SELECT id FROM articles) AND ? NOT IN (SELECT id FROM retiredArticles)
    ON CONFLICT(normalizedUrl) DO UPDATE SET archived = 0, position = excluded.position
    WHERE articles.archived = 1
    RETURNING id
  `).bind(id, url.href, key, createdAt, device ? "failed" : "preparing", device ? null : startedAt,
    device?.createdAt ?? null, startedAt, device?.opId ?? null, id, id);
  const [change, , replay] = await env.DB.batch<{ id: string }>([
    save, ...device ? receipt(env.DB, device.opId, id, key) : [],
  ]);
  const saved = change.results[0]?.id;
  if (!device && saved === id) ctx.waitUntil(prepare(env.DB, id, url.href, startedAt));
  return replay?.results[0].id ?? id;
}

export async function saveMetadata(db: D1Database, op: {
  id: string, opId: string, title: string, minutes: number, paragraph: number, remainingMinutes: number | null,
}) {
  const { id, opId, title, minutes, paragraph, remainingMinutes } = op;
  const [, , replay] = await db.batch<{ id: string }>([
    db.prepare(`
      UPDATE articles SET status = 'ready', title = coalesce(nullif(title, ''), ?1), minutes = coalesce(minutes, ?2),
        remainingMinutes = min(coalesce(minutes, ?2), coalesce(remainingMinutes, CASE WHEN paragraph = ?3 THEN ?4 END))
      WHERE id = ?5 AND url != '' AND reader IS NULL AND ${unseen}
    `).bind(title, minutes, paragraph, paragraph ? remainingMinutes : null, id, opId),
    ...receipt(db, opId, id),
  ]);
  return replay.results[0].id;
}

export function queueImageCleanup(db: D1Database, match: string) {
  return db.prepare(`
    INSERT OR REPLACE INTO imageCleanup (id, startedAt, deleteAfter)
    SELECT id, startedAt, CASE WHEN status = 'preparing' THEN startedAt + ${attemptLifetime} ELSE 0 END
    FROM articles WHERE startedAt IS NOT NULL AND ${match}
  `);
}

export async function retryArticle(env: Env, id: string, ctx: ExecutionContext, opId: string | null = null) {
  const now = Date.now();
  const match = `id = ? AND reader IS NULL AND (status = 'failed' OR ${stalled}) AND ${unseen}`;
  const args = [id, now - attemptLifetime, opId];
  const [, retry, , replay] = await env.DB.batch<{ id: string, url: string, startedAt: number }>([
    queueImageCleanup(env.DB, match).bind(...args),
    env.DB.prepare(`
      UPDATE articles SET status = 'preparing', startedAt = max(?, coalesce(startedAt + 1, 0))
      WHERE ${match} RETURNING url, startedAt
    `).bind(now, ...args),
    ...opId ? receipt(env.DB, opId, id) : [],
  ]);
  const attempt = retry.results[0];
  if (attempt) {
    ctx.waitUntil(cleanupImages(env));
    ctx.waitUntil(prepare(env.DB, id, attempt.url, attempt.startedAt));
  }
  return replay?.results[0].id ?? (attempt ? id : false);
}

export async function readArticle(db: D1Database, id: string) {
  const row = await db.prepare(`
    SELECT reader, paragraph, progressVersion AS version FROM articles WHERE id = ? AND status = 'ready' AND reader IS NOT NULL
  `)
    .bind(id).first<Progress & { reader: string }>();
  if (!row) return null;
  const { reader, ...progress } = row;
  return { images: [], ...JSON.parse(reader), progress };
}

async function prepare(db: D1Database, id: string, url: string, startedAt: number) {
  const match = "id = ? AND startedAt = ? AND status = 'preparing' AND reader IS NULL";
  try {
    const { title, minutes } = await extract(url, fetchRemote);
    await db.prepare(`
      UPDATE articles SET status = 'ready', title = ?, minutes = ?, remainingMinutes = min(remainingMinutes, ?)
      WHERE ${match}
    `).bind(title, minutes, minutes, id, startedAt).run();
  } catch {
    await db.prepare(`UPDATE articles SET status = 'failed' WHERE ${match}`).bind(id, startedAt).run();
  }
}
