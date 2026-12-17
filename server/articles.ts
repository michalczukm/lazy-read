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
        coalesce(startedAt, 0) AS contentVersion,
        ${visibleStatus} AS status
    FROM articles ${priorityJoin} ORDER BY position DESC, articles.rowid DESC
  `).bind(Date.now() - attemptLifetime).all<Omit<Article, "archived" | "progress"> & { archived: number, paragraph: number, progressVersion: number }>();
  return results.map(({ paragraph, progressVersion, ...article }) => ({
    ...article, archived: Boolean(article.archived), progress: { paragraph, version: progressVersion },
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
    SELECT ?, ?, ?, ?, 'preparing', ?, coalesce(?, (SELECT max(?, coalesce(max(position), 0) + 1) FROM articles))
    WHERE ${unseen} AND ? NOT IN (SELECT id FROM articles) AND ? NOT IN (SELECT id FROM retiredArticles)
    ON CONFLICT(normalizedUrl) DO UPDATE SET archived = 0, position = excluded.position
    WHERE articles.archived = 1
    RETURNING id
  `).bind(id, url.href, key, createdAt, startedAt, device?.createdAt ?? null, startedAt, device?.opId ?? null, id, id);
  const [change, , replay] = await env.DB.batch<{ id: string }>([
    save, ...device ? receipt(env.DB, device.opId, id, key) : [],
  ]);
  const saved = change.results[0]?.id;
  if (saved === id) ctx.waitUntil(prepare(env, id, url.href, startedAt));
  return replay?.results[0].id ?? id;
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
  const match = `id = ? AND (status = 'failed' OR ${stalled}) AND ${unseen}`;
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
    ctx.waitUntil(prepare(env, id, attempt.url, attempt.startedAt));
  }
  return replay?.results[0].id ?? (attempt ? id : false);
}

export async function readArticle(db: D1Database, id: string) {
  const row = await db.prepare("SELECT reader, paragraph, progressVersion AS version FROM articles WHERE id = ? AND status = 'ready'")
    .bind(id).first<Progress & { reader: string }>();
  if (!row) return null;
  const { reader, ...progress } = row;
  return { images: [], ...JSON.parse(reader), progress };
}

async function prepare(env: Env, id: string, url: string, startedAt: number) {
  let uploaded = false;
  try {
    const { title, minutes, reading } = await extract(url, fetchRemote, async (index, bytes, type) => {
      const key = `${id}/${startedAt}/${index}`;
      await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
      uploaded = true;
      return "/api/media/" + key;
    });
    const body = JSON.stringify(reading);
    // Leave room for metadata and URLs within D1's 2,000,000-byte row limit.
    if (new TextEncoder().encode(body + title).length > 1_500_000) throw new Error("Article too large");
    const result = await env.DB.prepare(`
      UPDATE articles SET status = 'ready', title = ?, minutes = ?, reader = ?
      WHERE id = ? AND startedAt = ?
    `).bind(title, minutes, body, id, startedAt).run();
    if (result.meta.changes) return;
  } catch {
    await env.DB.prepare("UPDATE articles SET status = 'failed' WHERE id = ? AND startedAt = ?")
      .bind(id, startedAt).run();
  }
  if (uploaded) {
    await env.DB.prepare("INSERT OR REPLACE INTO imageCleanup (id, startedAt) VALUES (?, ?)")
      .bind(id, startedAt).run();
    await cleanupImages(env);
  }
}
