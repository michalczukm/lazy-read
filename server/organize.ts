import { queueImageCleanup } from "./articles";

export async function organize({ DB: db }: Env, body: Record<string, unknown>) {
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
  if (action === "archive" || action === "restore") {
    const sql = action === "archive"
      ? "UPDATE articles SET archived = 1 WHERE id = ? AND archived = 0"
      : `UPDATE articles SET archived = 0, position = (SELECT max(position) + 1 FROM articles)
         WHERE id = ? AND archived = 1`;
    const result = await db.prepare(sql).bind(id).run();
    return result.meta.changes === 1 ? "ok" : "conflict";
  }
  if (action === "delete" && body.confirmed === true && typeof body.archived === "boolean") {
    const match = "id = ? AND archived = ?";
    const [, removed] = await db.batch([
      queueImageCleanup(db, match).bind(id, body.archived),
      db.prepare(`DELETE FROM articles WHERE ${match}`).bind(id, body.archived),
    ]);
    return removed.meta.changes ? "ok" : "conflict";
  }
  return "invalid";
}
