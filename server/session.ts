const lifetime = 30 * 24 * 60 * 60;
const cookieName = "__Host-session";

export function digest(value: string) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
}

function cookie(value: string, seconds: number) {
  return `${cookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
}

export async function loginLimit(request: Request, env: Env) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const check = await env.LIMITER.limit({ key: "login:" + ip });
  if (!check.success) return "Too many sign-in attempts. Try again in a minute.";
}

export async function validPassword(env: Env, password: unknown) {
  return !!env.OWNER_PASSWORD && typeof password === "string" &&
    crypto.subtle.timingSafeEqual(await digest(password), await digest(env.OWNER_PASSWORD));
}

export async function signIn(env: Env, password: unknown) {
  if (!await validPassword(env, password)) return null;
  const token = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expiresAt <= ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (tokenHash, expiresAt) VALUES (?, ?)")
      .bind(await digest(token), now + lifetime * 1000),
  ]);
  return cookie(token, lifetime);
}

export async function session(request: Request, db: D1Database) {
  const token = request.headers.get("Cookie")?.split(";")
    .map(part => part.trim()).find(part => part.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  if (!token) return null;
  const tokenHash = await digest(token);
  const expiresAt = await db.prepare("SELECT expiresAt FROM sessions WHERE tokenHash = ? AND expiresAt > ?")
    .bind(tokenHash, Date.now()).first<number>("expiresAt");
  return expiresAt ? { tokenHash, expiresAt } : null;
}

export async function signOut(db: D1Database, tokenHash: ArrayBuffer) {
  await db.prepare("DELETE FROM sessions WHERE tokenHash = ?").bind(tokenHash).run();
  return cookie("", 0);
}
