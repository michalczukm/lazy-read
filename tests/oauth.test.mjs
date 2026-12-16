import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { setup } from "./harness.mjs";
import { beforeRateLimitBurst, login, jsonPost } from "./client.mjs";
import { authorization, authorize, approve, clientId, consent, exchange, redirect, resource, withChatGPT } from "./oauth.mjs";

test("MCP advertises its HTTPS resource and ChatGPT-compatible OAuth without open registration", async t => {
  const { request } = await setup(t);
  const challenge = await request("/mcp", { method: "POST" });
  assert.equal(challenge.status, 401);
  const metadata = "https://reader.test/.well-known/oauth-protected-resource/mcp";
  assert.ok(challenge.headers.get("www-authenticate").includes(`resource_metadata="${metadata}"`));
  const resource = await (await request(metadata)).json();
  assert.equal(resource.resource, "https://reader.test/mcp");
  assert.deepEqual(resource.authorization_servers, ["https://reader.test"]);
  assert.deepEqual(resource.scopes_supported, ["queue:read", "articles:save"]);
  const issuer = await (await request("/.well-known/oauth-authorization-server")).json();
  assert.equal(issuer.issuer, "https://reader.test");
  assert.equal(issuer.authorization_endpoint, "https://reader.test/oauth/authorize");
  assert.equal(issuer.token_endpoint, "https://reader.test/oauth/token");
  assert.equal(issuer.registration_endpoint, undefined);
  assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
  assert.equal(issuer.client_id_metadata_document_supported, true);
  assert.equal(issuer.authorization_response_iss_parameter_supported, true);
  assert.equal((await request("/oauth/register", jsonPost({}))).status, 404);
});

test("the owner sees the exact access and can decline without sharing a password", async t => {
  const app = await setup(t, withChatGPT());
  const { headers, html, decide } = await consent(app);
  assert.match(headers.get("cache-control"), /no-store/);
  assert.match(headers.get("content-security-policy"), /frame-ancestors 'none'/);
  for (const term of ["ChatGPT", "chatgpt.com", "queue:read", "articles:save", "offline_access"]) {
    assert.ok(html.includes(term));
  }
  const denied = await decide({ decision: "deny" });
  assert.equal(denied.status, 302);
  const url = new URL(denied.headers.get("location"));
  assert.equal(url.origin + url.pathname, redirect);
  assert.equal(url.searchParams.get("state"), "chatgpt-state");
  assert.equal(url.searchParams.get("iss"), "https://reader.test");
  assert.equal(url.searchParams.get("error"), "access_denied");
  assert.ok(!url.searchParams.has("code"));
});

test("the owner can approve a short-lived access token with PKCE and renew it", async t => {
  const app = await setup(t, withChatGPT());
  const tokens = await authorize(app);
  assert.ok(tokens.refresh_token);
  assert.ok(tokens.expires_in > 0 && tokens.expires_in <= 600);
  assert.equal(tokens.scope, "queue:read articles:save offline_access");
  await app.advance(601_000);
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  const refreshed = await exchange(app, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  assert.equal(refreshed.status, 200);
  const updated = await refreshed.json();
  assert.ok(updated.access_token && updated.access_token !== tokens.access_token);
  assert.ok(updated.refresh_token && updated.refresh_token !== tokens.refresh_token);
});

test("the owner can cancel approval before ChatGPT exchanges the code", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const code = await approve(app);
  const status = async () => (await owner.get("/api/chatgpt")).json();
  assert.deepEqual(await status(), { active: false, pending: true });
  assert.equal((await exchange(app, { ...code, code_verifier: "a".repeat(43) })).status, 400);
  assert.deepEqual(await status(), { active: false, pending: true });
  assert.equal((await owner.post("/api/chatgpt/revoke")).status, 200);
  assert.deepEqual(await status(), { active: false });
  assert.equal((await exchange(app, code)).status, 400);
});

test("unused approvals and access without offline permission expire after ten minutes", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const status = async () => (await owner.get("/api/chatgpt")).json();
  const code = await approve(app);
  await app.advance(601_000);
  assert.deepEqual(await status(), { active: false });
  assert.equal((await exchange(app, code)).status, 400);

  await authorize(app, { scope: "queue:read articles:save" });
  assert.deepEqual(await status(), { active: true });
  await app.advance(1_202_000);
  assert.deepEqual(await status(), { active: false });
});

test("only the owner's browser can disconnect ChatGPT independently of the Shortcut", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const status = async () => (await owner.get("/api/chatgpt")).json();
  assert.deepEqual(await status(), { active: false });
  const { key } = await (await owner.post("/api/shortcut/key")).json();
  const tokens = await authorize(app);
  assert.deepEqual(await status(), { active: true });
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  const disconnect = "/api/chatgpt/revoke";
  assert.equal((await app.request("/api/chatgpt", { headers })).status, 401);
  assert.equal((await app.request("/api/library", { headers })).status, 401);
  assert.equal((await app.request(disconnect, jsonPost({}))).status, 401);
  assert.equal((await app.request("/mcp", { headers: { authorization: `Bearer ${key}` } })).status, 401);
  assert.equal((await owner.post(disconnect)).status, 200);
  assert.deepEqual(await status(), { active: false });
  assert.deepEqual(await (await owner.get("/api/shortcut/key")).json(), { active: true });
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  const refreshed = await exchange(app, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  assert.equal(refreshed.status, 400);
  assert.equal((await refreshed.json()).error, "invalid_grant");
});

test("the owner can see and disconnect ChatGPT even when KV cleanup fails", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const tokens = await authorize(app);
  await app.advance(1_000, { failOAuthKV: true });
  assert.deepEqual(await (await owner.get("/api/chatgpt")).json(), { active: true });
  assert.equal((await owner.post("/api/chatgpt/revoke")).status, 200);
  assert.deepEqual(await (await owner.get("/api/chatgpt")).json(), { active: false });

  await app.advance(2_000);
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  const refreshed = await exchange(app, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  assert.equal((await refreshed.json()).error, "invalid_grant");
});

test("only the exact ChatGPT client and callback can trigger client discovery", async t => {
  let lookups = 0;
  const app = await setup(t, request => {
    lookups++;
    return withChatGPT()(request);
  });
  const malicious = "https://other.test/client.json";
  for (const fields of [{ client_id: malicious }, { redirect_uri: redirect + "/other" }]) {
    const response = await app.request(authorization("test", fields));
    assert.equal(response.status, 400);
    assert.ok(!response.headers.has("location"));
    const token = await exchange(app, { grant_type: "authorization_code", ...fields });
    assert.equal(token.status, 400);
  }
  assert.equal(lookups, 0);
});

test("consent requires both scopes, S256 and one exact HTTPS resource", async t => {
  const app = await setup(t, withChatGPT());
  for (const fields of [
    { scope: "queue:read" }, { scope: "queue:read articles:save archive:read" },
    { code_challenge_method: "plain" }, { code_challenge: "" },
    { resource: "" }, { resource: resource + "/extra" }, { resource: "https://other.test/mcp" },
  ]) {
    assert.equal((await app.request(authorization("test", fields))).status, 400);
  }
  assert.equal((await app.request(authorization("test") + "&resource=" + resource)).status, 400);
  assert.equal((await app.request("http://reader.test/mcp")).status, 403);
});

test("an authorization code is single-use, bound to its verifier and resource", async t => {
  const app = await setup(t, withChatGPT());
  const code = await approve(app, { scope: "queue:read articles:save" });
  for (const fields of [
    { code_verifier: "a".repeat(43) }, { resource: resource + "/extra" }, { resource: "" },
    { redirect_uri: "https://other.test/" }, { scope: "queue:read articles:save archive:read" },
  ]) {
    const response = await exchange(app, { ...code, ...fields });
    assert.equal(response.status, 400);
    assert.ok(!(await response.json()).access_token);
  }
  const tokens = await (await exchange(app, code)).json();
  assert.ok(tokens.access_token);
  assert.ok(!tokens.refresh_token);
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  assert.equal((await app.request("https://other.test/mcp", { headers })).status, 401);
  assert.equal((await exchange(app, code)).status, 400);
});

test("owner approval is explicit, browser-bound and single-use", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const { decide } = await consent(app);
  const allow = { decision: "approve", password: app.password };
  assert.equal((await decide(allow, { origin: "https://other.test" })).status, 403);
  assert.equal((await decide(allow, { cookie: owner.cookie })).status, 400);
  assert.equal((await decide({ password: app.password })).status, 400);
  assert.equal((await decide({ ...allow, handle: "unknown" })).status, 400);
  assert.equal((await decide({ ...allow, extra: "x".repeat(17000) })).status, 413);
  assert.equal((await exchange(app, { code: "x".repeat(17000) })).status, 413);
  const wrong = await decide({ decision: "approve", password: "wrong" });
  assert.equal(wrong.status, 401);
  assert.ok(!wrong.headers.has("location"));
  const retry = await wrong.text();
  assert.ok(retry.includes('name="handle"'));
  assert.ok(!retry.includes("wrong"));
  assert.equal((await decide(allow)).status, 400);
  assert.deepEqual(await (await owner.get("/api/chatgpt")).json(), { active: false });
});

test("the password limit is shared by sign-in and consent", async t => {
  const app = await setup(t, withChatGPT());
  const { decide } = await consent(app);
  await beforeRateLimitBurst();
  for (let i = 0; i < 5; i++) {
    assert.equal((await app.request("/api/login", jsonPost({ password: "wrong" }))).status, 401);
  }
  const blocked = await decide({ decision: "approve", password: app.password });
  assert.equal(blocked.status, 429);
  assert.ok(!blocked.headers.has("location"));
});

test("ChatGPT can authenticate the code exchange with a signed client assertion", async t => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const app = await setup(t, withChatGPT(request => {
    assert.equal(request.url, "https://chatgpt.com/oauth/jwks.json");
    return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" }] });
  }));
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const header = encode({ kid: "test", alg: "RS256" });
  const payload = encode({
    iss: clientId, sub: clientId, aud: "https://reader.test/oauth/token",
    exp: Math.floor(Date.now() / 1000) + 60, jti: randomUUID(),
  });
  const input = header + "." + payload;
  const signature = sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
  const code = await approve(app);
  const send = assertion => app.request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      ...code, resource, client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    }),
  });
  assert.equal((await send(input + ".bad")).status, 401);
  assert.equal((await send(input + "." + signature)).status, 200);
});
