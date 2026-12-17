export const unseen = "NOT EXISTS (SELECT 1 FROM syncReceipts WHERE opId = ?)";

export function receipt(db: D1Database, opId: string, id: string, normalizedUrl?: string) {
  return [
    db.prepare(`
      INSERT OR IGNORE INTO syncReceipts (opId, id)
      VALUES (?1, coalesce((
        SELECT id FROM articles WHERE normalizedUrl = ?2 AND ?3 NOT IN (SELECT id FROM retiredArticles)
      ), ?3))
    `).bind(opId, normalizedUrl ?? null, id),
    db.prepare("SELECT id FROM syncReceipts WHERE opId = ?").bind(opId),
  ];
}
