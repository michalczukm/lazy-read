import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { login } from "./client.mjs";
import { setup } from "./harness.mjs";
import { authorization, connections, consent, register, withChatGPT } from "./oauth.mjs";

test("the password field identifies the error only after a failed approval", async t => {
  const app = await setup(t, withChatGPT());
  const { html, decide } = await consent(app);
  const field = "input[type=password]";
  assert.ok(!parseHTML(html).document.querySelector(field).hasAttribute("aria-invalid"));

  const response = await decide({ decision: "approve", password: "wrong" });
  const { document } = parseHTML(await response.text());
  const password = document.querySelector(field);
  assert.equal(password.getAttribute("aria-invalid"), "true");
  const error = document.getElementById(password.getAttribute("aria-describedby"));
  assert.equal(error.getAttribute("role"), "alert");
  assert.match(error.textContent, /incorrect password/i);
});

test("the consent page uses the library wordmark and allows only local fonts", async t => {
  const app = await setup(t, withChatGPT());
  const { html, headers } = await consent(app);
  const { document } = parseHTML(html);
  assert.equal(document.querySelector(".lazy-wordmark")?.textContent, "lazy-read.");
  assert.match(headers.get("content-security-policy"), /font-src 'self';/);
  const styles = document.querySelector("style").textContent;
  assert.match(styles, /Atkinson Hyperlegible Next/);
  assert.match(styles, /@font-face/);
  assert.doesNotMatch(styles, /https?:|@import/);
});

test("consent identifies the verified domain and return origin without trusting client branding", async t => {
  const name = 'Notes </bdi><img src=x onerror=alert(1)> & "News"';
  const client_id = "https://notes.test/oauth/client.json";
  const redirect_uri = "https://login.test:8443/callback?token=hidden";
  const app = await setup(t, () => Response.json({
    client_id,
    client_name: name,
    redirect_uris: [redirect_uri],
    token_endpoint_auth_method: "none",
    logo_uri: "https://branding.test/logo",
    client_uri: "https://branding.test/",
  }));
  const { html, headers } = await consent(app, { client_id, redirect_uri, scope: "queue:read articles:save" });
  const { document } = parseHTML(html);
  assert.ok(document.querySelector("h1").textContent.includes(name));
  const identity = [...document.querySelectorAll("strong")].map(node => node.textContent);
  assert.ok(identity.includes("notes.test"));
  assert.ok(identity.includes("https://login.test:8443"));
  assert.match(headers.get("content-security-policy"), /form-action 'self' https:\/\/login\.test:8443(?:;|$)/);
  assert.match(document.body.textContent, /replaces .*this client/i);
  assert.doesNotMatch(html, /branding\.test|token=hidden|offline_access|unverified/i);
  assert.equal(document.querySelector("img, script, iframe, a"), null);
});

test("a metadata change during consent cannot rename the client on retry or in Settings", async t => {
  const client_id = "https://notes.test/client.json";
  const redirect_uri = "https://notes.test/callback";
  let name = "Notes\u202e";
  const app = await setup(t, () => Response.json({
    client_id, client_name: name, redirect_uris: [redirect_uri], token_endpoint_auth_method: "none",
  }));
  const owner = await login(app);
  const { html, decide } = await consent(app, { client_id, redirect_uri });
  assert.equal(parseHTML(html).document.querySelector("h1 bdi").textContent, "Notes");

  name = "Renamed";
  const retry = await decide({ decision: "approve", password: "wrong" });
  assert.equal(retry.status, 401);
  const { document } = parseHTML(await retry.text());
  assert.equal(document.querySelector("h1 bdi").textContent, "Notes");
  const handle = document.querySelector("[name=handle]").value;
  const cookie = retry.headers.get("set-cookie").split(";")[0];
  const approved = await decide({ handle, decision: "approve", password: app.password }, { cookie });
  assert.equal(approved.status, 302);
  const [pending] = await connections(owner);
  assert.equal(pending.name, "Notes");
});

test("consent distinguishes same-named clients with stable references", async t => {
  const app = await setup(t);
  const first = await register(app);
  const second = await register(app);
  async function reference(client) {
    const { html } = await consent(app, client);
    const text = parseHTML(html).document.body.textContent;
    const match = text.match(/Client reference ([a-f0-9]{10})\b/);
    assert.ok(match);
    return match[1];
  }
  const shown = await reference(first);
  assert.equal(await reference(first), shown);
  assert.notEqual(await reference(second), shown);
});

test("a registered local app has an unverified name and a warning about the exact return origin", async t => {
  const app = await setup(t);
  const local = await register(app, { client_name: "Notes\u202e" + "X".repeat(200) });
  const { html, headers } = await consent(app, local);
  const { document } = parseHTML(html);
  assert.match(document.body.textContent, /unverified name/i);
  assert.match(document.body.textContent, /any app on this device/i);
  assert.ok(document.body.textContent.includes("http://127.0.0.1:3456"));
  assert.doesNotMatch(html, /\u202e|X{80}|chatgpt\.com|verified client domain/i);
  assert.match(headers.get("content-security-policy"), /form-action 'self' http:\/\/127\.0\.0\.1:3456(?:;|$)/);
});

test("IPv6 loopback callbacks receive approval and denial under a self-only form policy", async t => {
  const app = await setup(t);
  const client = await register(app, { redirect_uris: ["http://[::1]:4123/finish?source=notes"] });
  const state = "notes&\"<script>";
  for (const decision of ["deny", "approve"]) {
    const { headers, decide } = await consent(app, { ...client, state });
    assert.match(headers.get("content-security-policy"), /form-action 'self'(?:;|$)/);
    const response = await decide({ decision, password: app.password });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.ok(!response.headers.has("location"));
    const { document } = parseHTML(await response.text());
    assert.equal(document.querySelector("script"), null);
    const href = document.querySelector("a").getAttribute("href");
    assert.ok(document.querySelector('meta[http-equiv="refresh"]').content === "0;url=" + href);
    const url = new URL(href);
    assert.equal(url.origin + url.pathname, "http://[::1]:4123/finish");
    assert.equal(url.searchParams.get("source"), "notes");
    assert.equal(url.searchParams.get("state"), state);
    assert.equal(url.searchParams.get("iss"), "https://reader.test");
    assert.equal(url.searchParams.get("error"), decision === "deny" ? "access_denied" : null);
    assert.equal(url.searchParams.has("code"), decision === "approve");
  }
});

test("a callback host cannot add a wildcard or a directive to the form policy", async t => {
  const app = await setup(t);
  for (const host of ["*.example.com", "example.com;script-src"]) {
    const client = await register(app, { redirect_uris: [`https://${host}/callback`] });
    const response = await app.request(authorization("test", client));
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /<form/);
  }
});

test("Up next editing is optional and unchecked even when the client requests it", async t => {
  const app = await setup(t, withChatGPT());
  for (const scope of ["queue:read articles:save", "queue:read articles:save priorities:write"]) {
    const { html } = await consent(app, { scope });
    const { document } = parseHTML(html);
    const option = document.querySelector('form input[type="checkbox"][name="priorities"]');
    assert.equal(option?.value, "write");
    assert.equal(option.hasAttribute("checked"), false);
    assert.equal(option.hasAttribute("required"), false);
    assert.match(document.querySelector('label[for="priorities"]').textContent, /Up next/);
    assert.match(document.body.textContent, /priorities:write/);
    assert.match(document.body.textContent, /revoke access in Settings/i);
  }
});
