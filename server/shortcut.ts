import { digest } from "./session";

export async function shortcutActive(db: D1Database) {
  return !!await db.prepare("SELECT id FROM shortcut").first();
}

export async function issueShortcutKey(db: D1Database) {
  const key = crypto.randomUUID();
  await db.prepare("INSERT OR REPLACE INTO shortcut (id, keyHash) VALUES (1, ?)")
    .bind(await digest(key)).run();
  return key;
}

export async function revokeShortcutKey(db: D1Database) {
  await db.prepare("DELETE FROM shortcut").run();
}

export async function validShortcutKey(request: Request, db: D1Database) {
  const key = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!key) return false;
  return !!await db.prepare("SELECT id FROM shortcut WHERE keyHash = ?")
    .bind(await digest(key)).first();
}
