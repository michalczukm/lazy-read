import { listArticles, readArticle, retryArticle, saveArticle } from "./articles";
import { organize } from "./organize";
import { session, signIn, signOut } from "./session";

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  const invalid = () => error(400, "Send a JSON object.");
  if (!request.body) return invalid();
  const bytes = new Uint8Array(16 * 1024);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.length > bytes.length) return error(413, "Request too large.");
    bytes.set(chunk, length);
    length += chunk.length;
  }
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
    return body;
  } catch {
    return invalid();
  }
}

async function route(request: Request, env: Env, ctx: ExecutionContext) {
  const { pathname, origin } = new URL(request.url);
  if (!pathname.startsWith("/api/")) return error(404, "Not found.");
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== origin) return error(403, "Invalid request origin.");
    if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") {
      return error(415, "Send JSON with this request.");
    }
  }
  const route = request.method + " " + pathname;
  if (route === "POST /api/login") {
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const check = await env.LIMITER.limit({ key: "login:" + ip });
    if (!check.success) return error(429, "Too many sign-in attempts. Try again in a minute.");
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const cookie = await signIn(env, body.password);
    if (!cookie) return error(401, "Incorrect password.");
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
  }

  const owner = await session(request, env.DB);
  if (!owner) return error(401, "Sign in to open your library.");
  if (route === "POST /api/organize") {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const result = await organize(env.DB, body);
    if (result === "invalid") return error(400, "Invalid article action.");
    if (result === "conflict") return error(409, "Your library changed. Refresh and try again.");
    return Response.json({ ok: true });
  }
  if (route === "POST /api/logout") {
    const cookie = await signOut(env.DB, owner.tokenHash);
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
  }
  if (route === "GET /api/library") {
    return Response.json({ articles: await listArticles(env.DB), expiresAt: owner.expiresAt });
  }
  const retry = /^POST \/api\/articles\/([^/]+)\/retry$/.exec(route);
  if (retry) {
    return await retryArticle(env.DB, retry[1], ctx)
      ? Response.json({ ok: true })
      : error(409, "This article cannot be retried. Refresh your library.");
  }
  const read = /^GET \/api\/articles\/([^/]+)$/.exec(route);
  if (read) {
    const article = await readArticle(env.DB, read[1]);
    return article ? Response.json(article) : error(404, "Reader view unavailable.");
  }
  if (route === "POST /api/articles") {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    if (!await saveArticle(env.DB, body.url, ctx)) {
      return error(400, "Enter one public HTTPS article URL.");
    }
    return Response.json({ ok: true });
  }
  return error(404, "Not found.");
}

export default {
  async fetch(request, env, ctx) {
    const response = await route(request, env, ctx).catch(() =>
      error(503, "The library is unavailable. Try again.")
    );
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  },
} satisfies ExportedHandler<Env>;
