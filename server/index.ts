import { publicUrl } from "./url";
import { deviceCopy } from "../content/extract";
import { favicon } from "../content/images";
import { maxMetadataLength } from "../content/text";
import { fetchRemote } from "./remote";
import { z } from "zod";
import { themeChange, type ThemeChange } from "../shared";
import { readBody } from "./body";
import { importArticle } from "./import";
import { listConnections, oauth, revokeConnection } from "./oauth";
import { move, priorities, setPriorities } from "./priorities";
import { saveProgress } from "./progress";
import { duration } from "./reading-time";
import { listArticles, readArticle, retryArticle, saveArticle, saveMetadata } from "./articles";
import { cleanupImages, readImage } from "./images";
import { organize } from "./organize";
import { issueShortcutKey, revokeShortcutKey, shortcutActive, validShortcutKey } from "./shortcut";
import { loginLimit, session, signIn, signOut } from "./session";

const currentTheme = "SELECT active, preferredDark, version, opId FROM readingTheme WHERE version > 0";
const identity = { opId: z.uuid(), id: z.uuid() };
const operation = z.discriminatedUnion("action", [
  z.strictObject({
    ...identity, action: z.literal("save"), url: z.string(),
    createdAt: z.int().min(0).max(8_640_000_000_000_000),
  }),
  z.strictObject({
    ...identity, action: z.literal("metadata"), title: z.string().max(maxMetadataLength),
    minutes: duration, paragraph: z.int().nonnegative(), remainingMinutes: duration.nullable(),
  }),
  z.strictObject({ ...identity, action: z.literal("move"), before: z.uuid().nullish() }),
  z.strictObject({ ...identity, action: z.enum(["pin", "unpin"]) }),
  z.strictObject({ ...identity, action: z.enum(["archive", "restore", "retry"]) }),
  z.strictObject({ ...identity, action: z.literal("delete"), confirmed: z.literal(true), archived: z.boolean() }),
]);

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

async function readJson(request: Request, limit?: number): Promise<Record<string, unknown> | Response> {
  const invalid = () => error(400, "Send a JSON object.");
  if (!request.body) return invalid();
  const text = await readBody(request, limit);
  if (text instanceof Response) return text;
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
    return body;
  } catch {
    return invalid();
  }
}

async function route(request: Request, env: Env, ctx: ExecutionContext) {
  const { pathname, origin, protocol, searchParams } = new URL(request.url);
  if (pathname === "/mcp" || pathname.startsWith("/oauth/") || pathname.startsWith("/.well-known/")) {
    if (protocol !== "https:") return error(403, "Use HTTPS to connect an MCP client.");
    return oauth(request, env, ctx);
  }
  if (!pathname.startsWith("/api/")) return error(404, "Not found.");
  const route = request.method + " " + pathname;
  const shortcut = route === "POST /api/shortcut";
  if (request.method === "POST") {
    const from = request.headers.get("Origin");
    if (from !== origin && !(shortcut && !from)) return error(403, "Invalid request origin.");
    if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") {
      return error(415, "Send JSON with this request.");
    }
  }
  if (route === "POST /api/assist") {
    if (request.headers.get("cookie") || request.headers.has("authorization")) {
      return error(403, "Use assistance without credentials.");
    }
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const url = publicUrl(body.url);
    if (!url || Object.keys(body).length !== 1) return error(400, "Enter one public HTTPS article URL.");
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const icon = searchParams.has("icon");
    const check = await env.LIMITER.limit({ key: (icon ? "icon:" : "assist:") + ip });
    if (!check.success) return error(429, "Too many imports. Try again in a minute.");
    if (icon) {
      if (url.href !== url.origin + "/") return error(400, "Send only the site address.");
      const image = await favicon(url.origin, fetchRemote).catch(() => null);
      return image ? new Response(image) : new Response(null, { status: 204 });
    }
    const result = await deviceCopy(url.href, fetchRemote).catch(() => null);
    if (!result) return error(422, "Could not prepare this article.");
    const { title, minutes, copy, fingerprint } = result;
    const data = new FormData();
    data.set("article", JSON.stringify({ title, minutes, reading: copy.reading, missingImages: copy.missingImages, fingerprint }));
    if (result.charts.length) data.set("charts", JSON.stringify(result.charts));
    if ((searchParams.has("images") || result.charts.length) && result.template) data.set("template", result.template);
    for (const [path, image] of Object.entries(copy.images)) data.set(path, image, "image");
    return new Response(data);
  }
  if (route === "POST /api/login") {
    const limited = await loginLimit(request, env);
    if (limited) return error(429, limited);
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const cookie = await signIn(env, body.password);
    if (!cookie) return error(401, "Incorrect password.");
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
  }

  if (shortcut) {
    if (protocol !== "https:") return error(403, "Use the HTTPS Shortcut address.");
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const check = await env.LIMITER.limit({ key: "shortcut:" + ip });
    if (!check.success) return error(429, "Too many save attempts. Try again in a minute.");
    if (!await validShortcutKey(request, env.DB)) {
      return error(401, "Check the Shortcut key in lazy-read Settings.");
    }
  }
  const owner = shortcut ? null : await session(request, env.DB);
  if (shortcut || (owner && route === "POST /api/articles")) {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    if (!await saveArticle(env, body.url, ctx)) {
      return error(400, "Enter one public HTTPS article URL.");
    }
    return Response.json({ ok: true });
  }
  if (!owner) return error(401, "Sign in to open your library.");
  if (route === "GET /api/retired") {
    const { results } = await env.DB.prepare("SELECT id FROM retiredArticles").all<{ id: string }>();
    return Response.json(results.map(row => row.id));
  }
  if (route === "GET /api/priorities") return Response.json(await priorities(env.DB));
  if (route === "POST /api/priorities") {
    const body = await readJson(request, 1_000_000);
    if (body instanceof Response) return body;
    const parsed = z.strictObject({ ids: z.array(z.uuid()), version: z.int().nonnegative() }).safeParse(body);
    if (!parsed.success) return error(400, "Invalid Up next order.");
    const { ids, version } = parsed.data;
    if (!await setPriorities(env.DB, ids, version)) return error(409, "Up next changed. Review the transfer again.");
    return Response.json({ ok: true });
  }
  if (route === "POST /api/import") {
    const body = await readJson(request, 10_000_000);
    if (body instanceof Response) return body;
    const id = await importArticle(env, body);
    if (id === "invalid") return error(400, "Invalid article copy.");
    if (id === "conflict") return error(409, "Your library changed. Review the transfer again.");
    return Response.json({ ok: true, id });
  }
  if (route === "GET /api/mcp/connections") return listConnections(env.DB);
  if (route === "POST /api/mcp/revoke") {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    if (typeof body.id !== "string" || !body.id) return error(400, "Select a connection.");
    return revokeConnection(env, ctx, origin, body.id);
  }
  if (route === "GET /api/shortcut/key") {
    return Response.json({ active: await shortcutActive(env.DB) });
  }
  if (route === "POST /api/shortcut/key") {
    return Response.json({ key: await issueShortcutKey(env.DB) });
  }
  if (route === "POST /api/shortcut/revoke") {
    await revokeShortcutKey(env.DB);
    return Response.json({ ok: true });
  }
  if (route === "POST /api/sync") {
    const body = await readJson(request, 100_000);
    if (body instanceof Response) return body;
    const parsed = operation.safeParse(body);
    if (!parsed.success) return error(400, "Invalid library change.");
    const op = parsed.data;
    let id;
    if (op.action === "save") {
      id = await saveArticle(env, op.url, ctx, op);
      if (!id) return error(400, "Enter one public HTTPS article URL.");
    } else if (op.action === "metadata") {
      id = await saveMetadata(env.DB, op);
    } else if (op.action === "retry") {
      id = await retryArticle(env, op.id, ctx, op.opId);
    } else if (op.action === "move" || op.action === "pin" || op.action === "unpin") {
      id = await move(env.DB, op);
    } else {
      id = await organize(env, op, op.opId);
      if (op.action === "delete") ctx.waitUntil(cleanupImages(env));
    }
    return Response.json({ ok: true, id });
  }
  if (route === "POST /api/organize") {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const result = await organize(env, body);
    if (result === "invalid") return error(400, "Invalid article action.");
    if (result === "conflict") return error(409, "Your library changed. Refresh and try again.");
    if (body.action === "delete") ctx.waitUntil(cleanupImages(env));
    return Response.json({ ok: true });
  }
  if (route === "POST /api/logout") {
    const cookie = await signOut(env.DB, owner.tokenHash);
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
  }
  if (route === "GET /api/theme") return Response.json(await env.DB.prepare(currentTheme).first());
  if (route === "POST /api/theme") {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const parsed = themeChange.safeParse(body);
    if (!parsed.success) return error(400, "Invalid reading theme.");
    const { active, preferredDark, version, opId } = parsed.data;
    const [, current] = await env.DB.batch<ThemeChange>([
      env.DB.prepare(`
        UPDATE readingTheme SET active = ?, preferredDark = ?, version = version + 1, opId = ?
        WHERE version = ? AND EXISTS (SELECT 1 FROM sessions WHERE tokenHash = ? AND expiresAt > ?)
      `).bind(active, preferredDark, opId, version, owner.tokenHash, Date.now()),
      env.DB.prepare(currentTheme),
    ]);
    return Response.json(current.results[0] ?? null);
  }
  if (route === "GET /api/library") {
    ctx.waitUntil(cleanupImages(env));
    return Response.json({ articles: await listArticles(env.DB), expiresAt: owner.expiresAt });
  }
  const progress = /^POST \/api\/articles\/([^/]+)\/progress$/.exec(route);
  if (progress) {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    const saved = await saveProgress(env.DB, progress[1], body);
    if (saved === "invalid") return error(400, "Invalid reading progress.");
    return saved ? Response.json(saved) : error(404, "Reader view unavailable.");
  }
  const retry = /^POST \/api\/articles\/([^/]+)\/retry$/.exec(route);
  if (retry) {
    return await retryArticle(env, retry[1], ctx)
      ? Response.json({ ok: true })
      : error(409, "This article cannot be retried. Refresh your library.");
  }
  const image = /^GET \/api\/media\/([a-f0-9-]+\/\d+\/\d+)$/.exec(route);
  if (image) return await readImage(env, image[1]) ?? error(404, "Image unavailable.");
  const read = /^GET \/api\/articles\/([^/]+)$/.exec(route);
  if (read) {
    const article = await readArticle(env.DB, read[1]);
    return article ? Response.json(article) : error(404, "Reader view unavailable.");
  }
  return error(404, "Not found.");
}

export default {
  async fetch(request, env, ctx) {
    const response = await route(request, env, ctx).catch(() =>
      error(503, "The library is unavailable. Try again.")
    );
    response.headers.set("Cache-Control", "private, no-store");
    if (!response.headers.has("Content-Security-Policy")) {
      response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
    }
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  },
} satisfies ExportedHandler<Env>;
