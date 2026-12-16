import { deleteImages, saveImages } from "./images";
import { extract } from "./extract";
import type { Article, Progress } from "../shared";
import { publicUrl } from "./url";

// Workers can interrupt waitUntil after 30 seconds.
const attemptLifetime = 30_000;
const stalled = "(status = 'preparing' AND startedAt <= ?)";

export async function listArticles(db: D1Database): Promise<Article[]> {
  const { results } = await db.prepare(`
    SELECT id, url, title, archived, createdAt, minutes, paragraph, progressVersion,
        CASE WHEN ${stalled} THEN 'failed' ELSE status END AS status
    FROM articles ORDER BY position DESC
  `).bind(Date.now() - attemptLifetime).all<Omit<Article, "archived" | "progress"> & { archived: number, paragraph: number, progressVersion: number }>();
  return results.map(({ paragraph, progressVersion, ...article }) => ({
    ...article, archived: Boolean(article.archived), progress: { paragraph, version: progressVersion },
  }));
}

function normalizedUrl(original: URL) {
  const url = new URL(original.href);
  url.hash = "";
  const tracker = /^(utm_(source|medium|campaign|term|content|id)|fbclid|gclid|msclkid)(=|$)/i;
  url.search = url.search.slice(1).split("&").filter(param => !tracker.test(param)).join("&");
  return url.href;
}

export async function saveArticle(env: Env, input: unknown, ctx: ExecutionContext) {
  const url = publicUrl(input);
  if (!url) return false;
  const id = crypto.randomUUID();
  const startedAt = Date.now();
  const saved = await env.DB.prepare(`
    INSERT INTO articles (id, url, normalizedUrl, createdAt, status, startedAt, position)
    VALUES (?, ?, ?, ?, 'preparing', ?, (SELECT coalesce(max(position), 0) + 1 FROM articles))
    ON CONFLICT(normalizedUrl) DO UPDATE SET archived = 0, position = excluded.position
    WHERE articles.archived = 1
    RETURNING id
  `).bind(id, url.href, normalizedUrl(url), startedAt, startedAt).first<string>("id");
  if (saved === id) ctx.waitUntil(prepare(env, id, url.href, startedAt));
  return true;
}

export async function retryArticle(env: Env, id: string, ctx: ExecutionContext) {
  const startedAt = Date.now();
  const [previous, retry] = await env.DB.batch<{ url?: string, startedAt?: number }>([
    env.DB.prepare("SELECT startedAt FROM articles WHERE id = ?").bind(id),
    env.DB.prepare(`
      UPDATE articles SET status = 'preparing', startedAt = ?
      WHERE id = ? AND (status = 'failed' OR ${stalled})
      RETURNING url
    `).bind(startedAt, id, startedAt - attemptLifetime),
  ]);
  const url = retry.results[0]?.url;
  if (typeof url !== "string") return false;
  const interrupted = previous.results[0]?.startedAt;
  if (typeof interrupted === "number") ctx.waitUntil(deleteImages(env.MEDIA, id, interrupted));
  ctx.waitUntil(prepare(env, id, url, startedAt));
  return true;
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
    const { title, minutes, reading, imageUrls } = await extract(url);
    await saveImages(env.MEDIA, id, startedAt, reading, imageUrls);
    uploaded = reading.images.length > 0;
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
  if (uploaded) await deleteImages(env.MEDIA, id, startedAt);
}
