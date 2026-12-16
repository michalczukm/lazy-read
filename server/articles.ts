import type { Article } from "../shared";
import { publicUrl } from "./url";

export async function listArticles(db: D1Database): Promise<Article[]> {
  const { results } = await db.prepare(`
    SELECT id, url, title, archived, createdAt
    FROM articles ORDER BY position DESC
  `).all<Omit<Article, "archived"> & { archived: number }>();
  return results.map(article => ({ ...article, archived: Boolean(article.archived) }));
}

function normalizedUrl(original: URL) {
  const url = new URL(original.href);
  url.hash = "";
  const tracker = /^(utm_(source|medium|campaign|term|content|id)|fbclid|gclid|msclkid)(=|$)/i;
  url.search = url.search.slice(1).split("&").filter(param => !tracker.test(param)).join("&");
  return url.href;
}

export async function saveArticle(db: D1Database, input: unknown) {
  const url = publicUrl(input);
  if (!url) return false;
  await db.prepare(`
    INSERT INTO articles (id, url, normalizedUrl, createdAt, position)
    VALUES (?, ?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM articles))
    ON CONFLICT(normalizedUrl) DO UPDATE SET archived = 0, position = excluded.position
    WHERE articles.archived = 1
  `).bind(crypto.randomUUID(), url.href, normalizedUrl(url), Date.now()).run();
  return true;
}
