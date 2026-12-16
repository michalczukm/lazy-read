import assert from "node:assert/strict";
import test from "node:test";
import { parseHTML } from "linkedom";
import { setup } from "./harness.mjs";
import { consent, withChatGPT } from "./oauth.mjs";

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
