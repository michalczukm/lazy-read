import assert from "node:assert/strict";
import { hash, randomBytes } from "node:crypto";
import { login } from "./client.mjs";

export const clientId = "https://chatgpt.com/oauth/client.json";
export const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
export const resource = "https://reader.test/mcp";

export function withChatGPT(outbound = () => new Response(null, { status: 503 })) {
  return request => request.url === clientId
    ? Response.json({
        client_id: clientId,
        client_name: "ChatGPT",
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
        response_types: ["code"],
        token_endpoint_auth_method: "private_key_jwt",
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
        token_endpoint_auth_signing_alg: "RS256",
        jwks_uri: "https://chatgpt.com/oauth/jwks.json",
      })
    : outbound(request);
}

export async function connections(owner) {
  const response = await owner.get("/api/mcp/connections");
  assert.equal(response.status, 200);
  return (await response.json()).connections;
}

export async function register(app, metadata = {}) {
  const response = await app.request("/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Reader Desktop",
      redirect_uris: ["http://127.0.0.1:3456/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...metadata,
    }),
  });
  assert.equal(response.status, 201);
  const { client_id, redirect_uris } = await response.json();
  assert.ok(client_id);
  return { client_id, redirect_uri: redirect_uris[0] };
}

export function authorization(verifier, overrides = {}) {
  return "/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirect,
    resource,
    scope: "queue:read articles:save offline_access",
    code_challenge_method: "S256",
    code_challenge: hash("sha256", verifier, "base64url"),
    state: "chatgpt-state",
    ...overrides,
  });
}

export async function consent(app, overrides, reader) {
  reader ??= await login(app);
  const verifier = randomBytes(32).toString("base64url");
  const response = await app.request(authorization(verifier, overrides), { headers: { cookie: reader.cookie } });
  assert.equal(response.status, 200);
  const html = await response.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  assert.ok(handle);
  const binding = response.headers.get("set-cookie").split(";")[0];
  const decide = (fields, headers) => app.request("/oauth/authorize", {
    method: "POST",
    headers: { cookie: reader.cookie + "; " + binding, origin: "https://reader.test", ...headers },
    body: new URLSearchParams({ handle, ...fields }),
    redirect: "manual",
  });
  return { verifier, html, headers: response.headers, decide, binding };
}

export function exchange(app, fields) {
  return app.request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, resource, ...fields }),
  });
}

export async function approve(app, overrides = {}, { reader, ...approval } = {}) {
  const { verifier, decide } = await consent(app, overrides, reader);
  const approved = await decide({ decision: "approve", ...approval });
  assert.equal(approved.status, 302);
  const callback = new URL(approved.headers.get("location"));
  const expected = new URL(overrides.redirect_uri ?? redirect);
  assert.equal(callback.origin + callback.pathname, expected.origin + expected.pathname);
  for (const [name, value] of expected.searchParams) assert.equal(callback.searchParams.get(name), value);
  assert.equal(callback.searchParams.get("iss"), "https://reader.test");
  assert.equal(callback.searchParams.get("state"), overrides.state ?? "chatgpt-state");
  assert.ok(callback.searchParams.has("code"));
  return {
    grant_type: "authorization_code",
    ...overrides.client_id && { client_id: overrides.client_id },
    redirect_uri: overrides.redirect_uri ?? redirect,
    code: callback.searchParams.get("code"),
    code_verifier: verifier,
  };
}

export async function authorize(app, overrides, approval) {
  const response = await exchange(app, await approve(app, overrides, approval));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const tokens = await response.json();
  assert.ok(tokens.access_token);
  return tokens;
}
