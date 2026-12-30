import { digest, type LibraryEnv } from "./session";

export async function shortcutActive({ DB: db, readerId }: LibraryEnv) {
  return !!await db.prepare("SELECT 1 FROM shortcut WHERE readerId = ?").bind(readerId).first();
}

export async function issueShortcutKey({ DB: db, readerId }: LibraryEnv) {
  const key = crypto.randomUUID();
  await db.prepare(`
    INSERT INTO shortcut (readerId, keyHash) VALUES (?, ?)
    ON CONFLICT(readerId) DO UPDATE SET keyHash = excluded.keyHash
  `).bind(readerId, await digest(key)).run();
  return key;
}

export async function revokeShortcutKey({ DB: db, readerId }: LibraryEnv) {
  await db.prepare("DELETE FROM shortcut WHERE readerId = ?").bind(readerId).run();
}

export async function validShortcutKey(request: Request, db: D1Database) {
  const key = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!key) return null;
  return db.prepare(`
    SELECT readerId FROM shortcut JOIN readers USING (readerId) WHERE keyHash = ? AND suspended = 0
  `).bind(await digest(key)).first<string>("readerId");
}
