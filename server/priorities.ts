import { receipt, unseen } from "./receipts";

export const priorityJoin = `
  LEFT JOIN (
    SELECT value AS articleId, key AS upNext FROM priorities, json_each(priorities.ids)
  ) ON articleId = articles.id
`;

export async function priorities(db: D1Database) {
  const row = await db.prepare("SELECT version, ids FROM priorities").first<{ version: number, ids: string }>();
  return { version: row!.version, ids: JSON.parse(row!.ids) as string[] };
}

export async function setPriorities(db: D1Database, ids: string[], version: number) {
  const result = await db.prepare(`
    UPDATE priorities SET ids = ?1, version = version + 1
    WHERE version = ?2 AND json_array_length(?1) = (
      SELECT count(*) FROM articles WHERE archived = 0 AND id IN (SELECT value FROM json_each(?1))
    )
  `).bind(JSON.stringify(ids), version).run();
  return result.meta.changes === 1;
}

type PriorityEdit = { opId: string, id: string, action: "move" | "pin" | "unpin", before?: string | null };

export async function move(db: D1Database, { opId, id, action, before }: PriorityEdit) {
  const [, , result] = await db.batch<{ id: string }>([
    db.prepare(`
      UPDATE priorities SET version = version + 1, ids = (
        SELECT json_group_array(value) FROM (
          SELECT value, key AS rank FROM json_each(ids) WHERE value != ?1
          UNION ALL
          SELECT ?1, coalesce((SELECT key FROM json_each(ids) WHERE value = ?2), json_array_length(ids)) - 0.5
          WHERE ?3 != 'unpin'
          ORDER BY rank
        )
      )
      WHERE EXISTS (SELECT 1 FROM articles WHERE id = ?1 AND archived = 0)
        AND (?3 != 'pin' OR ?1 NOT IN (SELECT value FROM json_each(ids)))
        AND ${unseen}
    `).bind(id, before ?? null, action, opId),
    ...receipt(db, opId, id),
  ]);
  return result.results[0].id;
}

export function removePriority(db: D1Database, match: string) {
  return db.prepare(`
    UPDATE priorities SET version = version + 1, ids = (
      SELECT json_group_array(value) FROM json_each(ids) WHERE value != ?1
    )
    WHERE ?1 IN (SELECT value FROM json_each(ids)) AND EXISTS (SELECT 1 FROM articles WHERE ${match})
  `);
}
