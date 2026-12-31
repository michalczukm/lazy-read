import type { LibraryEnv } from "./session";

export const unseen = "NOT EXISTS (SELECT 1 FROM syncReceipts WHERE readerId = ?1 AND opId = ?)";

export function receipt({ DB: db, readerId }: LibraryEnv, opId: string, id: string, normalizedUrl?: string) {
  return [
    db.prepare(`
      INSERT OR IGNORE INTO syncReceipts (readerId, opId, id)
      VALUES (?1, ?2, coalesce((
        SELECT id FROM articles WHERE readerId = ?1 AND normalizedUrl = ?3
          AND NOT EXISTS (SELECT 1 FROM retiredArticles WHERE readerId = ?1 AND id = ?4)
      ), ?4))
    `).bind(readerId, opId, normalizedUrl ?? null, id),
    db.prepare("SELECT id FROM syncReceipts WHERE readerId = ? AND opId = ?").bind(readerId, opId),
  ];
}
