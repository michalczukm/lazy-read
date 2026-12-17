import { receipt, unseen } from "./receipts";
import { removePriority } from "./priorities";
import { queueImageCleanup } from "./articles";

export async function organize({ DB: db }: Env, body: Record<string, unknown>, opId: string | null = null) {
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
        WHERE a.id = ? AND b.id = ? AND a.archived = 0 AND b.archived = 0
          AND a.position > b.position AND NOT EXISTS (
            SELECT 1 FROM articles
            WHERE archived = 0 AND position > b.position AND position < a.position
          )
      )
      WHERE id IN (upperId, lowerId)
    `).bind(above, below).run();
    return result.meta.changes === 2 ? "ok" : "conflict";
  }
  const writes: D1PreparedStatement[] = [];
  if (action === "restore") {
    writes.push(db.prepare(`
      UPDATE articles SET archived = 0, position = (SELECT max(position) + 1 FROM articles)
      WHERE id = ? AND archived = 1 AND ${unseen}
    `).bind(id, opId));
  } else if (action === "archive" ||
    (action === "delete" && body.confirmed === true && typeof body.archived === "boolean")) {
    const match = `id = ? AND archived = ? AND ${unseen}`;
    const args = [id, action === "archive" ? false : body.archived, opId];
    writes.push(removePriority(db, match).bind(id, ...args));
    if (action === "delete") {
      writes.push(db.prepare(`
        INSERT INTO retiredArticles (id) SELECT id FROM articles WHERE ${match}
      `).bind(...args));
      writes.push(queueImageCleanup(db, match).bind(...args));
      writes.push(db.prepare(`DELETE FROM articles WHERE ${match}`).bind(...args));
    } else {
      writes.push(db.prepare(`UPDATE articles SET archived = 1 WHERE ${match}`).bind(...args));
    }
  } else return "invalid";
  const results = await db.batch<{ id: string }>([...writes, ...opId ? receipt(db, opId, id) : []]);
  if (opId) return results.at(-1)!.results[0].id;
  return results.at(-1)!.meta.changes ? "ok" : "conflict";
}
