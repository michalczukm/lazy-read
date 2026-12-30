import { receipt, unseen } from "./receipts";
import type { LibraryEnv } from "./session";

export const priorityJoin = `
  LEFT JOIN (
    SELECT value AS articleId, key AS upNext FROM priorities, json_each(priorities.ids) WHERE priorities.readerId = ?1
  ) ON articleId = articles.id
`;

export async function priorities({ DB: db, readerId }: LibraryEnv) {
  const row = await db.prepare("SELECT version, ids FROM priorities WHERE readerId = ?")
    .bind(readerId).first<{ version: number, ids: string }>();
  return { version: row!.version, ids: JSON.parse(row!.ids) as string[] };
}

export async function setPriorities({ DB: db, readerId }: LibraryEnv, ids: string[], version: number) {
  const result = await db.prepare(`
    UPDATE priorities SET ids = ?2, version = version + 1
    WHERE readerId = ?1 AND version = ?3 AND json_array_length(?2) = (
      SELECT count(*) FROM articles WHERE readerId = ?1 AND archived = 0 AND id IN (SELECT value FROM json_each(?2))
    )
  `).bind(readerId, JSON.stringify(ids), version).run();
  return result.meta.changes === 1;
}

type PriorityEdit = { opId: string, id: string, action: "move" | "pin" | "unpin", before?: string | null };

export async function move(env: LibraryEnv, { opId, id, action, before }: PriorityEdit) {
  const { DB: db, readerId } = env;
  const [, , result] = await db.batch<{ id: string }>([
    db.prepare(`
      UPDATE priorities SET version = version + 1, ids = (
        SELECT json_group_array(value) FROM (
          SELECT value, key AS rank FROM json_each(ids) WHERE value != ?2
          UNION ALL
          SELECT ?2, coalesce((SELECT key FROM json_each(ids) WHERE value = ?3), json_array_length(ids)) - 0.5
          WHERE ?4 != 'unpin'
          ORDER BY rank
        )
      )
      WHERE readerId = ?1 AND EXISTS (SELECT 1 FROM articles WHERE readerId = ?1 AND id = ?2 AND archived = 0)
        AND (?4 != 'pin' OR ?2 NOT IN (SELECT value FROM json_each(ids)))
        AND ${unseen}
    `).bind(readerId, id, before ?? null, action, opId),
    ...receipt(env, opId, id),
  ]);
  return result.results[0].id;
}

export function removePriority({ DB: db, readerId }: LibraryEnv, id: string, match: string, ...args: unknown[]) {
  return db.prepare(`
    UPDATE priorities SET version = version + 1, ids = (
      SELECT json_group_array(value) FROM json_each(ids) WHERE value != ?2
    )
    WHERE readerId = ?1 AND ?2 IN (SELECT value FROM json_each(ids))
      AND EXISTS (SELECT 1 FROM articles WHERE readerId = ?1 AND ${match})
  `).bind(readerId, id, ...args);
}
