import { authenticate, revokeSession, workos } from "./workos";

export type LibraryEnv = Env & { readerId: string };

const lifetime = 90 * 24 * 60 * 60;
const loginLifetime = 10 * 60;
const cookieName = "__Host-session";
const loginCookie = "__Host-login";
// Allow time for authentication, discovery and the signing-key fetch if a Worker is interrupted.
const refreshLease = 30_000;

export function digest(value: string) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
}

function cookie(name: string, value: string, seconds: number) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
}

function readCookie(request: Request, name: string) {
  return request.headers.get("Cookie")?.split(";")
    .map(part => part.trim()).find(part => part.startsWith(name + "="))?.slice(name.length + 1);
}

async function deviceSession(request: Request, db: D1Database) {
  const token = readCookie(request, cookieName);
  if (!token) return null;
  const tokenHash = await digest(token);
  const row = await db.prepare("SELECT readerId, sessionId FROM sessions WHERE tokenHash = ?")
    .bind(tokenHash).first<{ readerId: string; sessionId: string }>();
  return row && { ...row, tokenHash };
}

function appOrigin(request: Request, env: Env) {
  const { origin, protocol, hostname } = new URL(request.url);
  return origin === env.APP_ORIGIN && (protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1");
}

export async function loginLimit(request: Request, env: Env) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const check = await env.LIMITER.limit({ key: "login:" + ip });
  if (!check.success) return "Too many sign-in attempts. Try again in a minute.";
}

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { Location: location, "Referrer-Policy": "no-referrer" } });
}

export async function startLogin(request: Request, env: Env, returnTo: string, expectedReader?: string) {
  if (!appOrigin(request, env) || !env.WORKOS_CLIENT_ID || !env.WORKOS_API_KEY ||
      new URL(returnTo, env.APP_ORIGIN).origin !== env.APP_ORIGIN) {
    return Response.json({ error: "Cloud sign-in is unavailable." }, { status: 503 });
  }
  const state = crypto.randomUUID();
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const verifierHash = await digest(verifier);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pendingLogins WHERE expiresAt <= ?").bind(now),
    env.DB.prepare("INSERT INTO pendingLogins (state, verifierHash, returnTo, expectedReader, expiresAt) VALUES (?, ?, ?, ?, ?)")
      .bind(state, verifierHash, returnTo, expectedReader ?? null, now + loginLifetime * 1000),
  ]);
  const params = new URLSearchParams({
    provider: "authkit", client_id: env.WORKOS_CLIENT_ID, response_type: "code",
    redirect_uri: env.APP_ORIGIN + "/api/callback", state,
    max_age: String(lifetime), code_challenge_method: "S256", code_challenge: Buffer.from(verifierHash).toString("base64url"),
  });
  const { pathname, searchParams } = new URL(request.url);
  const invitation = searchParams.get("invitation_token");
  if (request.method === "GET" && pathname === "/api/login" && invitation) params.set("invitation_token", invitation);
  const response = redirect(workos + "/authorize?" + params);
  response.headers.set("Set-Cookie", cookie(loginCookie, verifier, loginLifetime));
  return response;
}

export async function callback(request: Request, env: Env) {
  const invalid = redirect("/#auth-error");
  const params = new URL(request.url).searchParams;
  const verifier = readCookie(request, loginCookie);
  const state = params.get("state");
  const code = params.get("code");
  if (!appOrigin(request, env) || !state || !verifier || params.getAll("state").length !== 1) return invalid;
  try {
    const pending = await env.DB.prepare(`
      UPDATE pendingLogins SET exchanging = 1
      WHERE state = ? AND verifierHash = ? AND expiresAt > ? AND exchanging = 0
      RETURNING returnTo, expectedReader
    `).bind(state, await digest(verifier), Date.now()).first<{ returnTo: string; expectedReader: string | null }>();
    if (!pending || !code || params.has("error") || params.getAll("code").length !== 1) return invalid;
    const auth = await authenticate(env, { code, code_verifier: verifier });
    if (!auth) return invalid;
    const now = Date.now();
    const expiresAt = Math.min(auth.signedInAt, now) + lifetime * 1000;
    if (expiresAt <= now) return invalid;

    const previous = await deviceSession(request, env.DB);
    if (pending.expectedReader) {
      const owner = await env.DB.prepare("SELECT readerId FROM readers WHERE workosId = ?")
        .bind(auth.workosId).first<string>("readerId");
      if (owner !== pending.expectedReader) {
        await revokeSession(env, auth.sessionId);
        return redirect("/#wrong-account");
      }
    }
    const readerId = await env.DB.prepare(`
      INSERT INTO readers (readerId, workosId, email) VALUES (?, ?, ?)
      ON CONFLICT(workosId) DO UPDATE SET email = excluded.email WHERE suspended = 0 RETURNING readerId
    `).bind(crypto.randomUUID(), auth.workosId, auth.email).first<string>("readerId");
    if (!readerId) {
      await revokeSession(env, auth.sessionId);
      return invalid;
    }
    if (previous && previous.sessionId !== auth.sessionId) await revokeSession(env, previous.sessionId);
    const token = crypto.randomUUID();
    const [, inserted] = await env.DB.batch([
      // Sign-out can cancel this login while the token exchange is in flight.
      env.DB.prepare("DELETE FROM pendingLogins WHERE state = ? AND expiresAt > ?").bind(state, Date.now()),
      env.DB.prepare(`
        INSERT INTO sessions (tokenHash, readerId, sessionId, refreshToken, accessExpiresAt, expiresAt)
        SELECT ?, readerId, ?, ?, ?, ? FROM readers WHERE readerId = ? AND suspended = 0 AND changes() = 1
      `).bind(await digest(token), auth.sessionId, auth.refreshToken, auth.accessExpiresAt, expiresAt, readerId),
      env.DB.prepare("DELETE FROM sessions WHERE expiresAt <= ? OR (tokenHash = ? AND changes() = 1)")
        .bind(now, previous?.tokenHash ?? null),
      env.DB.prepare("INSERT OR IGNORE INTO priorities (readerId) VALUES (?)").bind(readerId),
      env.DB.prepare("INSERT OR IGNORE INTO readingTheme (readerId) VALUES (?)").bind(readerId),
    ]);
    if (!inserted.meta.changes) {
      await revokeSession(env, auth.sessionId);
      return invalid;
    }
    const response = redirect(pending.returnTo);
    response.headers.append("Set-Cookie", cookie(cookieName, token, Math.ceil((expiresAt - now) / 1000)));
    response.headers.append("Set-Cookie", cookie(loginCookie, "", 0));
    return response;
  } catch {
    return invalid;
  }
}

type Session = {
  readerId: string; email: string; workosId: string; sessionId: string;
  refreshToken: string; refreshUntil: number; accessExpiresAt: number; expiresAt: number;
};

export async function session(request: Request, env: Env) {
  const token = readCookie(request, cookieName);
  if (!token || !appOrigin(request, env)) return null;
  const tokenHash = await digest(token);
  const current = () => env.DB.prepare(`
    SELECT readerId, email, workosId, sessionId, refreshToken, refreshUntil, accessExpiresAt, expiresAt
    FROM sessions JOIN readers USING (readerId)
    WHERE tokenHash = ? AND expiresAt > ? AND suspended = 0 AND refreshToken IS NOT NULL
  `).bind(tokenHash, Date.now()).first<Session>();
  let row = await current();
  for (let delay = 50; row && row.accessExpiresAt <= Date.now(); delay *= 2) {
    const now = Date.now();
    const until = now + refreshLease;
    const claimed = row.refreshUntil <= now && await env.DB.prepare(`
      UPDATE sessions SET refreshUntil = ? WHERE tokenHash = ? AND refreshUntil <= ?
        AND accessExpiresAt <= ? AND refreshToken IS NOT NULL AND expiresAt > ?
    `).bind(until, tokenHash, now, now, now).run();
    if (claimed && claimed.meta.changes) {
      await refresh(env, tokenHash, row, until);
      row = await current();
      break;
    }
    if (delay > 2000) throw new Error("Session refresh still in progress");
    await new Promise(resolve => setTimeout(resolve, delay));
    row = await current();
  }
  if (!row || row.accessExpiresAt <= Date.now()) return null;
  const { readerId, email, expiresAt } = row;
  return { readerId, email, expiresAt, tokenHash };
}

async function refresh(env: Env, tokenHash: ArrayBuffer, row: Session, until: number) {
  try {
    const auth = await authenticate(env, { refresh_token: row.refreshToken });
    const valid = auth && auth.workosId === row.workosId && auth.sessionId === row.sessionId;
    await env.DB.batch([
      env.DB.prepare(`
        UPDATE sessions SET refreshToken = ?, accessExpiresAt = ?, refreshUntil = 0
        WHERE tokenHash = ? AND refreshUntil = ? AND refreshToken IS NOT NULL AND expiresAt > ?
      `).bind(valid ? auth.refreshToken : null, valid ? auth.accessExpiresAt : 0, tokenHash, until, Date.now()),
      env.DB.prepare("UPDATE readers SET email = ? WHERE readerId = ? AND changes() = 1")
        .bind(valid ? auth.email : row.email, row.readerId),
    ]);
  } catch (error) {
    await env.DB.prepare("UPDATE sessions SET refreshUntil = 0 WHERE tokenHash = ? AND refreshUntil = ?")
      .bind(tokenHash, until).run();
    throw error;
  }
}

export async function signOut(request: Request, env: Env) {
  if (!appOrigin(request, env)) return new Response(null, { status: 403 });
  const row = await deviceSession(request, env.DB);
  if (row && row.readerId !== request.headers.get("X-Reader")) return new Response(null, { status: 401 });
  const verifier = readCookie(request, loginCookie);
  if (verifier) await env.DB.prepare("DELETE FROM pendingLogins WHERE verifierHash = ?").bind(await digest(verifier)).run();
  if (row) {
    // Disable local access first, retaining the provider session ID for a retry during an outage.
    await env.DB.prepare("UPDATE sessions SET refreshToken = NULL, accessExpiresAt = 0 WHERE tokenHash = ?")
      .bind(row.tokenHash).run();
    await revokeSession(env, row.sessionId);
    await env.DB.prepare("DELETE FROM sessions WHERE tokenHash = ?").bind(row.tokenHash).run();
  }
  const response = Response.json({ ok: true });
  response.headers.append("Set-Cookie", cookie(cookieName, "", 0));
  response.headers.append("Set-Cookie", cookie(loginCookie, "", 0));
  return response;
}
