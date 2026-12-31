import { receipt, unseen } from "./receipts";
import { removePriority } from "./priorities";
import { queueImageCleanup } from "./articles";
import type { LibraryEnv } from "./session";

export async function organize(env: LibraryEnv, body: Record<string, unknown>, opId: string | null = null) {
  const { DB: db, readerId } = env;
  const { action, id, neighbor } = body;
  if (typeof id !== "string") return "invalid";
  if ((action === "up" || action === "down") && typeof neighbor === "string") {
    const [above, below] = action === "up" ? [neighbor, id] : [id, neighbor];
    const result = await db.prepare(`
      UPDATE articles
      SET position = CASE id WHEN upperId THEN lowerPosition ELSE upperPosition END
      FROM (
        SELECT a.id upperId, b.id lowerId, a.position upperPosition, b.position lowerPosition
        FROM articles a, articles b
        WHERE a.readerId = ?1 AND b.readerId = ?1 AND a.id = ?2 AND b.id = ?3 AND a.archived = 0 AND b.archived = 0
          AND a.position > b.position AND NOT EXISTS (
            SELECT 1 FROM articles
            WHERE readerId = ?1 AND archived = 0 AND position > b.position AND position < a.position
          )
      )
      WHERE readerId = ?1 AND id IN (upperId, lowerId)
    `).bind(readerId, above, below).run();
    return result.meta.changes === 2 ? "ok" : "conflict";
  }
  const writes: D1PreparedStatement[] = [];
  if (action === "restore") {
    writes.push(db.prepare(`
      UPDATE articles SET archived = 0, position = (SELECT max(position) + 1 FROM articles WHERE readerId = ?1)
      WHERE readerId = ?1 AND id = ? AND archived = 1 AND ${unseen}
    `).bind(readerId, id, opId));
  } else if (action === "archive" ||
    (action === "delete" && body.confirmed === true && typeof body.archived === "boolean")) {
    const match = `id = ? AND archived = ? AND ${unseen}`;
    const args = [id, action === "archive" ? false : body.archived, opId];
    writes.push(removePriority(env, id, match, ...args));
    if (action === "delete") {
      writes.push(db.prepare(`
        INSERT INTO retiredArticles (readerId, id) SELECT readerId, id FROM articles WHERE readerId = ?1 AND ${match}
      `).bind(readerId, ...args));
      writes.push(queueImageCleanup(env, match, ...args));
      writes.push(db.prepare(`DELETE FROM articles WHERE readerId = ?1 AND ${match}`).bind(readerId, ...args));
    } else {
      writes.push(db.prepare(`UPDATE articles SET archived = 1 WHERE readerId = ?1 AND ${match}`).bind(readerId, ...args));
    }
  } else return "invalid";
  const results = await db.batch<{ id: string }>([...writes, ...opId ? receipt(env, opId, id) : []]);
  if (opId) return results.at(-1)!.results[0].id;
  return results.at(-1)!.meta.changes ? "ok" : "conflict";
}
