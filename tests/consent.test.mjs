import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { setup } from "./harness.mjs";
import { authorization, consent, register, withChatGPT } from "./oauth.mjs";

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

test("a callback host cannot add a wildcard or a directive to the form policy", async t => {
  const app = await setup(t);
  for (const host of ["*.example.com", "example.com;script-src"]) {
    const client = await register(app, { redirect_uris: [`https://${host}/callback`] });
    const response = await app.request(authorization("test", client));
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /<form/);
  }
});
