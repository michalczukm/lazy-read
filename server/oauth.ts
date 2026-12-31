import { Buffer } from "node:buffer";
import {
  AuthorizationError, CimdFetchError, OAuthAuthorizationServer, OAuthResourceServer,
  OAuthError, insufficientScope,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";

import { readBody } from "./body";
import { clientReference, type ConsentRequest, returnToClient, showConsent } from "./consent";
import { type LibraryEnv, loginLimit, session } from "./session";
import { editScope, handleMcp, type McpClient, requiredScopes } from "./mcp";

const scopes = [...requiredScopes, "offline_access", editScope];
// workers-oauth-provider fixes the authorization code lifetime at 600 seconds.
const codeTTL = 600;
const accessTokenTTL = 600;
const refreshTokenTTL = 30 * 24 * 60 * 60;

// KV deletions propagate asynchronously. D1 invalidates access and refresh tokens immediately.
function currentConnection(db: D1Database, readerId: string, clientId: string) {
  return db.prepare(
    "SELECT connection, grantId, redirectOrigin FROM mcpConnections JOIN readers USING (readerId) " +
    "WHERE readerId = ? AND clientId = ? AND expiresAt > ? AND suspended = 0"
  ).bind(readerId, clientId, Date.now()).first<{ connection: string; grantId: string | null; redirectOrigin: string }>();
}

function authorizationServer(origin: string, issued?: (readerId: string, connection: string, grantId: string, ttl: number) => void) {
  return new OAuthAuthorizationServer<ReturnType<typeof oauthEnv>>({
    issuer: origin,
    resources: [origin + "/mcp"],
    authorizeEndpoint: "/oauth/authorize",
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: scopes,
    accessTokenTTL,
    refreshTokenTTL,
    onError: () => {},
    async tokenExchangeCallback({ env, userId, clientId, props, scope, grantId, grantType }) {
      const current = await currentConnection(env.DB, userId, clientId);
      const initial = grantType === "authorization_code";
      if (!current || props.connection !== current.connection || current.grantId !== (initial ? null : grantId)) {
        throw new OAuthError("invalid_grant", { description: "This client has been disconnected." });
      }
      const offline = scope.includes("offline_access");
      if (initial) issued?.(userId, props.connection, grantId, offline ? refreshTokenTTL : accessTokenTTL);
      if (!offline) return { refreshTokenTTL: 0 };
    },
  });
}

export async function listConnections({ DB: db, readerId }: LibraryEnv) {
  const { results } = await db.prepare(
    "SELECT connection AS id, name, clientId, clientDomain, redirectOrigin, canEditPriorities, grantId IS NULL AS pending " +
    "FROM mcpConnections WHERE readerId = ? AND expiresAt > ? ORDER BY name, connection"
  ).bind(readerId, Date.now()).all<{ clientId: string; pending: number; canEditPriorities: number }>();
  const connections = await Promise.all(results.map(async ({ clientId, pending, canEditPriorities, ...row }) => ({
    ...row, reference: await clientReference(clientId), pending: !!pending, canEditPriorities: canEditPriorities ? true : undefined,
  })));
  return Response.json({ connections });
}

export async function revokeConnection(env: LibraryEnv, ctx: ExecutionContext, origin: string, id: string) {
  const grantId = await env.DB.prepare("DELETE FROM mcpConnections WHERE readerId = ? AND connection = ? RETURNING grantId")
    .bind(env.readerId, id).first<string>("grantId");
  if (grantId) {
    const api = authorizationServer(origin).getOAuthApi(oauthEnv(env));
    ctx.waitUntil(api.revokeGrant(grantId, env.readerId).catch(() => {}));
  }
  return Response.json({ ok: true });
}

function invalid(error = "invalid_request") {
  return Response.json({ error }, { status: 400 });
}

function validScopes(scope: string | null) {
  const values = scope?.split(" ").filter(Boolean) ?? [];
  return requiredScopes.every(item => values.includes(item)) && values.every(item => scopes.includes(item));
}

function repeated(fields: URLSearchParams) {
  return new Set(fields.keys()).size !== fields.size;
}

async function readForm(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded") {
    return invalid();
  }
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const form = new URLSearchParams(body);
  return repeated(form) ? invalid() : form;
}

async function discoveryLimit(request: Request, env: Env) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  const { success } = await env.LIMITER.limit({ key: new URL(request.url).pathname + ":" + ip });
  if (!success) return Response.json({ error: "temporarily_unavailable" }, { status: 429 });
}

function endpointError(request: Request, response: Response) {
  const origin = request.headers.get("Origin");
  if (origin) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Expose-Headers", "WWW-Authenticate, Retry-After");
    response.headers.append("Vary", "Origin");
  }
  return response;
}

async function registrationRequest(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return invalid();
  const body = await readBody(request);
  if (body instanceof Response) return body;
  return new Request(request.url, { method: "POST", headers: request.headers, body });
}

async function tokenRequest(request: Request, resource: string) {
  const form = await readForm(request);
  if (form instanceof Response) return form;
  if (form.get("redirect_uri") === "") return invalid("invalid_grant");
  if (form.has("grant_type") && form.get("resource") !== resource) return invalid("invalid_target");
  if (form.has("scope") && !validScopes(form.get("scope"))) return invalid("invalid_scope");
  return new Request(request.url, { method: "POST", headers: request.headers, body: form });
}

// KV keys stop at 512 bytes. The provider resolves Basic, JWT and form IDs before this lookup.
function oauthStore(kv: KVNamespace): KVNamespace {
  return {
    get: new Proxy(kv.get, {
      apply(get, _, args) {
        const [key] = args;
        if (typeof key === "string" && key.startsWith("client:") && new TextEncoder().encode(key).length > 512) {
          return Promise.resolve(null);
        }
        return Reflect.apply(get, kv, args);
      },
    }),
    getWithMetadata: kv.getWithMetadata.bind(kv),
    put: kv.put.bind(kv),
    list: kv.list.bind(kv),
    delete: kv.delete.bind(kv),
  };
}

function oauthEnv(env: Env) {
  return { ...env, OAUTH_KV: oauthStore(env.READER_OAUTH) };
}

export async function oauth(request: Request, env: Env, ctx: ExecutionContext) {
  const { pathname, origin } = new URL(request.url);
  const resource = origin + "/mcp";
  const providerEnv = oauthEnv(env);
  let activation: D1PreparedStatement | undefined;
  const issuer = authorizationServer(origin, (readerId, connection, grantId, ttl) => {
    activation = env.DB.prepare(
      "UPDATE mcpConnections SET grantId = ?, expiresAt = ? WHERE readerId = ? AND connection = ? AND grantId IS NULL"
    ).bind(grantId, Date.now() + ttl * 1000, readerId, connection);
  });
  if (request.method === "POST" && (pathname === "/oauth/register" || pathname === "/oauth/token")) {
    const checked = pathname === "/oauth/register"
      ? await registrationRequest(request)
      : await tokenRequest(request, resource);
    if (checked instanceof Response) return endpointError(request, checked);
    const limited = await discoveryLimit(request, env);
    if (limited) return endpointError(request, limited);
    const response = await issuer.fetch(checked, providerEnv, ctx);
    if (response.ok && activation && !(await activation.run()).meta.changes) {
      return endpointError(request, invalid("invalid_grant"));
    }
    return response;
  }
  if (pathname === "/oauth/authorize") {
    try {
      return await authorize(request, issuer.getOAuthApi(providerEnv), env);
    } catch (error) {
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        return new Response("Start a new connection from your MCP client.", { status: 400 });
      }
      throw error;
    }
  }
  if (pathname === "/mcp" || pathname === "/.well-known/oauth-protected-resource/mcp") {
    const mcp = new OAuthResourceServer<Env, McpClient>({
      resourceMetadata: { resource, authorization_servers: [origin] },
      requiredScopes,
      validateToken: () => async (audience, token) => {
        const grant = await issuer.validateToken(audience, token, providerEnv);
        if (!grant) return null;
        const current = await currentConnection(env.DB, grant.userId, grant.clientId);
        if (!current?.grantId || grant.props.connection !== current.connection) return null;
        return { ...grant, props: {
          readerId: grant.userId, clientId: grant.clientId, redirectOrigin: current.redirectOrigin,
          edit: grant.scope.includes(editScope),
        } };
      },
      handler: {
        async fetch(request, env, ctx) {
          if (!requiredScopes.every(scope => ctx.auth.scope.includes(scope))) {
            return insufficientScope(ctx.auth, requiredScopes);
          }
          return handleMcp(request, env, ctx, ctx.props);
        },
      },
    });
    return mcp.fetch(request, env, ctx);
  }
  if (pathname === "/oauth/register" || pathname === "/oauth/token" ||
      pathname === "/.well-known/oauth-authorization-server") return issuer.fetch(request, providerEnv, ctx);
  return new Response(null, { status: 404 });
}

async function authorize(request: Request, api: OAuthHelpers, env: Env) {
  const { origin, searchParams } = new URL(request.url);
  if (request.method === "GET") {
    if (request.url.length > 16 * 1024) return new Response(null, { status: 413 });
    if (repeated(searchParams) || !searchParams.get("state") ||
        !/^[A-Za-z0-9_-]{43}$/.test(searchParams.get("code_challenge") ?? "") ||
        searchParams.get("code_challenge_method") !== "S256") return invalid();
    if (searchParams.get("resource") !== origin + "/mcp") return invalid("invalid_target");
    if (!validScopes(searchParams.get("scope"))) return invalid("invalid_scope");
    const limited = await discoveryLimit(request, env);
    if (limited) return limited;
    return showConsent(api, request, env);
  }
  if (request.method !== "POST" || request.headers.get("Origin") !== origin) {
    return new Response("Invalid request origin.", { status: 403 });
  }
  const form = await readForm(request);
  if (form instanceof Response) return form;
  const handle = String(form.get("handle"));
  if (form.get("decision") === "deny") {
    const { redirectTo, headers } = await api.denyConsent(request, handle);
    return returnToClient(redirectTo, headers);
  }
  if (form.get("decision") !== "approve") return new Response("Approval required.", { status: 400 });
  const { request: approved, headers } = await api.approveConsent(request, handle);
  const auth: ConsentRequest = approved;
  if (auth.issuer !== origin || !auth.identity) return invalid("invalid_target");
  const limited = await loginLimit(request, env);
  if (limited) return new Response(limited, { status: 429 });
  const reader = await session(request, env);
  if (!reader || auth.sessionHash !== Buffer.from(reader.tokenHash).toString("base64url")) {
    return new Response("Your session changed. Start a new connection from your MCP client.", { status: 403, headers });
  }
  const { name, clientDomain, redirectOrigin } = auth.identity;
  const connection = crypto.randomUUID();
  const scope = auth.scope.filter(item => item !== editScope);
  if (form.get("priorities") === "write") scope.push(editScope);
  const { redirectTo } = await api.completeAuthorization({
    request: auth,
    userId: reader.readerId,
    scope,
    metadata: { connection },
    props: { connection },
    revokeExistingGrants: true,
  });
  await env.DB.prepare(
    "INSERT OR REPLACE INTO mcpConnections (readerId, clientId, connection, name, clientDomain, redirectOrigin, expiresAt, canEditPriorities) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(reader.readerId, auth.clientId, connection, name, clientDomain, redirectOrigin,
    Date.now() + codeTTL * 1000, scope.includes(editScope)).run();
  return returnToClient(redirectTo, headers);
}
