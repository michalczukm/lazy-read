import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { setup } from "./harness.mjs";
import { beforeRateLimitBurst, login, jsonPost } from "./client.mjs";
import { authorization, authorize, approve, clientId, connections, consent, exchange, redirect, register, resource, withChatGPT } from "./oauth.mjs";

test("MCP advertises its HTTPS resource and support for both client metadata documents and dynamic registration", async t => {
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
  assert.equal(issuer.registration_endpoint, "https://reader.test/oauth/register");
  assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
  assert.equal(issuer.client_id_metadata_document_supported, true);
  assert.equal(issuer.authorization_response_iss_parameter_supported, true);
});

test("registration supplies a client ID without granting the client access", async t => {
  const app = await setup(t);
  const { client_id } = await register(app);
  const headers = { authorization: `Bearer ${client_id}` };
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  assert.equal((await app.request("/api/library", { headers })).status, 401);
});

test("a desktop client chooses a loopback port and any redirect supplied at exchange must match", async t => {
  const app = await setup(t);
  const owner = await login(app);
  const client = await register(app);
  const code = await approve(app, { ...client, redirect_uri: "http://127.0.0.1:4123/callback" });
  const [pending] = await connections(owner);
  assert.deepEqual(pending, {
    id: pending.id, name: "Reader Desktop", clientDomain: null, reference: pending.reference,
    redirectOrigin: "http://127.0.0.1:4123", pending: true,
  });
  assert.ok(pending.id && pending.id !== client.client_id);
  assert.match(pending.reference, /^[a-f0-9]{10}$/);
  assert.equal((await exchange(app, { ...code, ...client })).status, 400);
  assert.equal((await exchange(app, { ...code, redirect_uri: "" })).status, 400);
  const response = await exchange(app, code);
  assert.equal(response.status, 200);
  assert.ok((await response.json()).refresh_token);
  assert.deepEqual(await connections(owner), [{ ...pending, pending: false }]);

  const next = await approve(app, client);
  delete next.redirect_uri;
  assert.equal((await exchange(app, next)).status, 200);
});

test("a confidential registered client must authenticate at the token endpoint", async t => {
  const app = await setup(t);
  const redirect_uri = "https://client.test/finish";
  const registration = await app.request("/oauth/register", jsonPost({
    token_endpoint_auth_method: "client_secret_basic", redirect_uris: [redirect_uri],
  }));
  assert.equal(registration.status, 201);
  const { client_id, client_secret } = await registration.json();
  const { code, code_verifier } = await approve(app, { client_id, redirect_uri, scope: "queue:read articles:save" });
  const send = secret => app.request("/oauth/token", {
    method: "POST",
    headers: { authorization: `Basic ${btoa(client_id + ":" + secret)}`, origin: "https://client.test" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier, redirect_uri, resource }),
  });
  assert.equal((await send("wrong")).status, 401);
  const response = await send(client_secret);
  assert.equal(response.status, 200);
  assert.ok(response.headers.has("access-control-allow-origin"));
  assert.ok((await response.json()).access_token);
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
  const [pending] = await connections(owner);
  assert.deepEqual(pending, {
    id: pending.id, name: "ChatGPT", clientDomain: "chatgpt.com", reference: "7555f92010",
    redirectOrigin: "https://chatgpt.com", pending: true,
  });
  assert.equal((await exchange(app, { ...code, code_verifier: "a".repeat(43) })).status, 400);
  assert.deepEqual(await connections(owner), [pending]);
  assert.equal((await owner.post("/api/mcp/revoke", { id: pending.id })).status, 200);
  assert.deepEqual(await connections(owner), []);
  assert.equal((await exchange(app, code)).status, 400);
});

test("unused approvals and access without offline permission expire after ten minutes", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const code = await approve(app);
  await app.advance(601_000);
  assert.deepEqual(await connections(owner), []);
  assert.equal((await exchange(app, code)).status, 400);

  await authorize(app, { scope: "queue:read articles:save" });
  assert.equal((await connections(owner))[0].pending, false);
  await app.advance(1_202_000);
  assert.deepEqual(await connections(owner), []);
});

test("only the owner's browser can disconnect ChatGPT independently of the Shortcut", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  assert.deepEqual(await connections(owner), []);
  const { key } = await (await owner.post("/api/shortcut/key")).json();
  const tokens = await authorize(app);
  assert.equal((await connections(owner))[0].pending, false);
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  const disconnect = "/api/mcp/revoke";
  const { id } = (await connections(owner))[0];
  assert.equal((await app.request("/api/mcp/connections", { headers })).status, 401);
  assert.equal((await app.request("/api/library", { headers })).status, 401);
  assert.equal((await app.request(disconnect, jsonPost({ id }))).status, 401);
  assert.equal((await app.request("/mcp", { headers: { authorization: `Bearer ${key}` } })).status, 401);
  assert.equal((await owner.post(disconnect)).status, 400);
  assert.equal((await owner.post(disconnect, { id })).status, 200);
  assert.deepEqual(await connections(owner), []);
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
  const [{ id }] = await connections(owner);
  assert.equal((await owner.post("/api/mcp/revoke", { id })).status, 200);
  assert.deepEqual(await connections(owner), []);

  await app.advance(2_000);
  const headers = { authorization: `Bearer ${tokens.access_token}` };
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  const refreshed = await exchange(app, { grant_type: "refresh_token", refresh_token: tokens.refresh_token });
  assert.equal((await refreshed.json()).error, "invalid_grant");
});

test("replacing one client rejects its previous grant and a stale disconnect cannot revoke its replacement", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  const desktop = await register(app);
  const first = await authorize(app, desktop);
  const [previous] = await connections(owner);
  const chat = await authorize(app);
  const replacement = await authorize(app, desktop);
  assert.equal((await owner.post("/api/mcp/revoke", { id: previous.id })).status, 200);
  const active = await connections(owner);
  assert.equal(active.length, 2);
  assert.ok(active.every(client => client.id !== previous.id && !client.pending));
  const refresh = (tokens, client_id) => exchange(app, {
    grant_type: "refresh_token", client_id, refresh_token: tokens.refresh_token,
  });
  const headers = { authorization: `Bearer ${first.access_token}` };
  assert.equal((await app.request("/mcp", { headers })).status, 401);
  assert.equal((await refresh(replacement, desktop.client_id)).status, 200);
  assert.equal((await refresh(chat, clientId)).status, 200);
});

test("only registered HTTPS or loopback redirects can receive consent", async t => {
  const app = await setup(t, withChatGPT());
  for (const uri of ["http://app.test/callback", "https://user@app.test/callback", "https://app.test/#fragment"]) {
    const response = await app.request("/oauth/register", jsonPost({ redirect_uris: [uri] }));
    assert.equal(response.status, 400);
    assert.ok(!response.headers.has("location"));
  }
  const desktop = await register(app);
  for (const fields of [
    { client_id: "unregistered" }, { redirect_uri: redirect + "/other" },
    { ...desktop, redirect_uri: "http://127.0.0.1:3456/other" },
    { ...desktop, redirect_uri: "http://localhost:3456/callback" },
  ]) {
    const response = await app.request(authorization("test", fields));
    assert.equal(response.status, 400);
    assert.ok(!response.headers.has("location"));
  }
});

test("malformed client documents fail locally without redirecting the browser", async t => {
  const app = await setup(t, request => {
    if (request.url.endsWith("/invalid")) return new Response("bad json");
    return Response.json({ client_id: clientId, redirect_uris: [redirect] });
  });
  for (const client_id of ["https://client.test/invalid", "https://client.test/mismatch"]) {
    const response = await app.request(authorization("test", { client_id }));
    assert.equal(response.status, 400);
    assert.ok(!response.headers.has("location"));
  }
});

test("oversized opaque client IDs fail as unknown clients, including Basic credentials", async t => {
  const app = await setup(t);
  const fields = { grant_type: "authorization_code", code: "bad", resource };
  for (const client_id of ["x".repeat(506), "é".repeat(253)]) {
    const response = await app.request(authorization("test", { client_id }));
    assert.equal(response.status, 400);
    assert.ok(!response.headers.has("location"));
    const token = await exchange(app, { ...fields, client_id });
    assert.equal(token.status, 401);
    assert.equal((await token.json()).error, "invalid_client");
  }
  const basic = await app.request("/oauth/token", {
    method: "POST",
    headers: { authorization: `Basic ${btoa("x".repeat(506) + ":secret")}` },
    body: new URLSearchParams(fields),
  });
  assert.equal(basic.status, 401);
  assert.match(basic.headers.get("www-authenticate"), /^Basic/);
});

test("browser clients can read malformed registration and token errors without opening the owner API", async t => {
  const app = await setup(t);
  const headers = { origin: "https://client.test" };
  for (const path of ["/oauth/register", "/oauth/token"]) {
    const response = await app.request(path, { method: "POST", headers });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("access-control-allow-origin"), headers.origin);
    assert.match(response.headers.get("vary"), /Origin/);
    assert.ok(!response.headers.has("access-control-allow-credentials"));
  }
  const owner = await login(app);
  const response = await app.request("/api/mcp/connections", { headers: { ...headers, cookie: owner.cookie } });
  assert.equal(response.status, 200);
  assert.ok(!response.headers.has("access-control-allow-origin"));
});

test("registration and client discovery are bounded and rate limited per endpoint", async t => {
  const app = await setup(t, withChatGPT());
  const metadata = { redirect_uris: [redirect] };
  const large = await app.request("/oauth/register", jsonPost({ ...metadata, client_name: "a".repeat(17000) }));
  assert.equal(large.status, 413);
  assert.equal((await app.request("/oauth/authorize?" + "x".repeat(17000))).status, 413);
  const origin = "https://client.test";
  const attempts = [
    [origin, () => app.request("/oauth/register", {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(metadata),
    })],
    [origin, () => app.request("/oauth/token", {
      method: "POST", headers: { origin },
      body: new URLSearchParams({ client_id: clientId, grant_type: "authorization_code", code: "bad", resource }),
    })],
    [null, () => app.request(authorization("test"), { headers: { origin } })],
  ];
  for (const [allowedOrigin, attempt] of attempts) {
    await beforeRateLimitBurst();
    for (let i = 0; i < 5; i++) assert.notEqual((await attempt()).status, 429);
    const limited = await attempt();
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("access-control-allow-origin"), allowedOrigin);
  }
  assert.ok(await login(app));
});

test("consent requires both scopes, S256 and one exact HTTPS resource", async t => {
  const app = await setup(t, withChatGPT());
  for (const fields of [
    { scope: "queue:read" }, { scope: "queue:read articles:save archive:read" },
    { state: "" }, { code_challenge_method: "plain" }, { code_challenge: "" },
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
  assert.deepEqual(await connections(owner), []);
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
  const code = await approve(app, {}, { priorities: "write" });
  const send = assertion => app.request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      ...code, resource, client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      client_assertion: assertion,
    }),
  });
  assert.equal((await send(input + ".bad")).status, 401);
  const response = await send(input + "." + signature);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).scope, "queue:read articles:save offline_access priorities:write");
});

test("requesting priority access during authorization or refresh cannot grant it without owner consent", async t => {
  const app = await setup(t, withChatGPT());
  const scope = "queue:read articles:save offline_access priorities:write";
  const basic = await authorize(app, { scope });
  assert.equal(basic.scope, "queue:read articles:save offline_access");
  const refreshed = await exchange(app, { grant_type: "refresh_token", refresh_token: basic.refresh_token, scope });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).scope, basic.scope);
});

test("Settings identifies approved Up next editors until reauthorization removes that permission", async t => {
  const app = await setup(t, withChatGPT());
  const owner = await login(app);
  await authorize(app, {}, { priorities: "write" });
  assert.equal((await connections(owner))[0].canEditPriorities, true);
  await authorize(app);
  assert.ok(!(await connections(owner))[0].canEditPriorities);
});
