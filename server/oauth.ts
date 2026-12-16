import {
  AuthorizationError, CimdFetchError, OAuthAuthorizationServer, OAuthResourceServer,
  OAuthError, insufficientScope,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";

import { readBody } from "./body";
import { showConsent } from "./consent";
import { loginLimit, validPassword } from "./session";
import { handleMcp, requiredScopes } from "./mcp";

const clientId = "https://chatgpt.com/oauth/client.json";
const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
const scopes = [...requiredScopes, "offline_access"];
// workers-oauth-provider fixes the authorization code lifetime at 600 seconds.
const codeTTL = 600;
const accessTokenTTL = 600;
const refreshTokenTTL = 30 * 24 * 60 * 60;

// KV deletions propagate asynchronously. D1 invalidates access and refresh tokens immediately.
function currentConnection(db: D1Database) {
  return db.prepare("SELECT connection, grantId FROM chatgpt WHERE expiresAt > ?")
    .bind(Date.now()).first<{ connection: string; grantId: string | null }>();
}

function authorizationServer(origin: string, issued?: (connection: string, grantId: string, ttl: number) => void) {
  return new OAuthAuthorizationServer<Env>({
    issuer: origin,
    resources: [origin + "/mcp"],
    authorizeEndpoint: "/oauth/authorize",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: scopes,
    accessTokenTTL,
    refreshTokenTTL,
    onError: () => {},
    async tokenExchangeCallback({ env, props, scope, grantId, grantType }) {
      const current = await currentConnection(env.DB);
      const initial = grantType === "authorization_code";
      if (!current || props.connection !== current.connection || current.grantId !== (initial ? null : grantId)) {
        throw new OAuthError("invalid_grant", { description: "ChatGPT has been disconnected." });
      }
      const offline = scope.includes("offline_access");
      if (initial) issued?.(props.connection, grantId, offline ? refreshTokenTTL : accessTokenTTL);
      if (!offline) return { refreshTokenTTL: 0 };
    },
  });
}

export async function chatGPTConnection(request: Request, env: Env, ctx: ExecutionContext) {
  if (request.method === "GET") {
    const current = await currentConnection(env.DB);
    if (current && !current.grantId) return Response.json({ active: false, pending: true });
    return Response.json({ active: !!current });
  }
  const grantId = await env.DB.prepare("DELETE FROM chatgpt RETURNING grantId").first<string>("grantId");
  if (grantId) {
    const api = authorizationServer(new URL(request.url).origin).getOAuthApi(env);
    ctx.waitUntil(api.revokeGrant(grantId, "owner").catch(() => {}));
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

async function tokenRequest(request: Request, resource: string) {
  const form = await readForm(request);
  if (form instanceof Response) return form;
  // A signed assertion can omit client_id. Pin lookup to ChatGPT before validating its signature.
  if (!form.has("client_id") && form.has("client_assertion")) form.set("client_id", clientId);
  if (form.get("client_id") !== clientId || request.headers.has("Authorization")) {
    return invalid("invalid_client");
  }
  if (form.has("redirect_uri") && form.get("redirect_uri") !== redirectUri) return invalid("invalid_grant");
  if (form.has("grant_type") && form.get("resource") !== resource) return invalid("invalid_target");
  if (form.has("scope") && !validScopes(form.get("scope"))) return invalid("invalid_scope");
  return new Request(request.url, { method: "POST", body: form });
}

export async function oauth(request: Request, env: Env, ctx: ExecutionContext) {
  const { pathname, origin } = new URL(request.url);
  const resource = origin + "/mcp";
  let activation: D1PreparedStatement | undefined;
  const issuer = authorizationServer(origin, (connection, grantId, ttl) => {
    activation = env.DB.prepare(
      "UPDATE chatgpt SET grantId = ?, expiresAt = ? WHERE connection = ? AND grantId IS NULL"
    ).bind(grantId, Date.now() + ttl * 1000, connection);
  });
  if (pathname === "/oauth/token" && request.method === "POST") {
    const checked = await tokenRequest(request, resource);
    if (checked instanceof Response) return checked;
    const response = await issuer.fetch(checked, env, ctx);
    if (response.ok && activation && !(await activation.run()).meta.changes) return invalid("invalid_grant");
    return response;
  }
  if (pathname === "/oauth/authorize") {
    try {
      return await authorize(request, issuer.getOAuthApi(env), env);
    } catch (error) {
      if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
        return new Response("Start a new connection from ChatGPT.", { status: 400 });
      }
      throw error;
    }
  }
  if (pathname === "/mcp" || pathname === "/.well-known/oauth-protected-resource/mcp") {
    const mcp = new OAuthResourceServer<Env>({
      resourceMetadata: { resource, authorization_servers: [origin] },
      requiredScopes,
      validateToken: env => async (audience, token) => {
        const grant = await issuer.validateToken(audience, token, env);
        if (!grant || grant.clientId !== clientId || grant.userId !== "owner") return null;
        const current = await currentConnection(env.DB);
        return current?.grantId && grant.props.connection === current.connection ? grant : null;
      },
      handler: {
        async fetch(request, env, ctx) {
          if (!requiredScopes.every(scope => ctx.auth.scope.includes(scope))) {
            return insufficientScope(ctx.auth, requiredScopes);
          }
          return handleMcp(request, env, ctx);
        },
      },
    });
    return mcp.fetch(request, env, ctx);
  }
  return issuer.fetch(request, env, ctx);
}

async function authorize(request: Request, api: OAuthHelpers, env: Env) {
  const { origin, searchParams } = new URL(request.url);
  if (request.method === "GET") {
    if (searchParams.get("client_id") !== clientId || searchParams.get("redirect_uri") !== redirectUri) {
      return new Response("Only ChatGPT can connect.", { status: 400 });
    }
    if (repeated(searchParams) || !searchParams.get("state") ||
        !/^[A-Za-z0-9_-]{43}$/.test(searchParams.get("code_challenge") ?? "") ||
        searchParams.get("code_challenge_method") !== "S256") return invalid();
    if (searchParams.get("resource") !== origin + "/mcp") return invalid("invalid_target");
    if (!validScopes(searchParams.get("scope"))) return invalid("invalid_scope");
    return showConsent(api, await api.parseAuthRequest(request));
  }
  if (request.method !== "POST" || request.headers.get("Origin") !== origin) {
    return new Response("Invalid request origin.", { status: 403 });
  }
  const form = await readForm(request);
  if (form instanceof Response) return form;
  const handle = String(form.get("handle"));
  if (form.get("decision") === "deny") {
    const { headers } = await api.denyConsent(request, handle);
    return new Response(null, { status: 302, headers });
  }
  if (form.get("decision") !== "approve") return new Response("Approval required.", { status: 400 });
  const approved = await api.approveConsent(request, handle);
  if (approved.request.issuer !== origin) return invalid("invalid_target");
  const limited = await loginLimit(request, env);
  if (limited) return new Response(limited, { status: 429 });
  if (!await validPassword(env, form.get("password"))) {
    return showConsent(api, approved.request, approved.headers);
  }
  const connection = crypto.randomUUID();
  const { redirectTo } = await api.completeAuthorization({
    request: approved.request,
    userId: "owner",
    scope: approved.request.scope,
    metadata: { connection },
    props: { connection },
    revokeExistingGrants: true,
  });
  await env.DB.prepare("INSERT OR REPLACE INTO chatgpt (id, connection, expiresAt) VALUES (1, ?, ?)")
    .bind(connection, Date.now() + codeTTL * 1000).run();
  approved.headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}
