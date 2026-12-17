import { Buffer } from "node:buffer";
import { AuthorizationError, type AuthRequest, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import tokens from "@lazy/theme/tokens.css?inline";
import fonts from "@lazy/theme/fonts.css?inline";
import base from "@lazy/theme/base.css?inline";
import components from "@lazy/theme/components.css?inline";
import { digest } from "./session";

export async function clientReference(clientId: string) {
  return Buffer.from(await digest(clientId), 0, 5).toString("hex");
}

function escape(value: string) {
  return value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

// CSP form-action cannot express IPv6 literals, so a form redirect to one is blocked.
function isIPv6(target: string) {
  return new URL(target).hostname.startsWith("[");
}

export function returnToClient(redirectTo: string, headers: Headers) {
  if (!isIPv6(redirectTo)) {
    headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers });
  }
  headers.delete("Location");
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const url = escape(redirectTo);
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Return to your MCP client · lazy-read</title>
<meta http-equiv="refresh" content="0;url=${url}"></head>
<body><a href="${url}">Return to your MCP client</a></body></html>`, { headers });
}

async function describeClient(api: OAuthHelpers, auth: AuthRequest) {
  const { clientName, clientDomain, redirectUri, redirectIsLoopback } = await api.describeConsent(auth);
  const redirect = new URL(redirectUri);
  // URL parsing accepts hosts containing CSP wildcards and directive separators.
  for (const host of [clientDomain, redirect.hostname]) {
    if (host && (host.length > 254 || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/i.test(host))) {
      throw new AuthorizationError("invalid_request", { description: "Invalid client or redirect domain." });
    }
  }
  const clean = clientName.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim();
  const name = [...clean].slice(0, 80).join("") || "Unnamed client";
  return { name, clientDomain: clientDomain ?? null, redirectOrigin: redirect.origin, redirectIsLoopback };
}

export type ConsentRequest = AuthRequest & { identity?: Awaited<ReturnType<typeof describeClient>> };

export async function showConsent(api: OAuthHelpers, auth: ConsentRequest, retry?: Headers) {
  const identity = auth.identity ?? await describeClient(api, auth);
  const { name, clientDomain, redirectOrigin, redirectIsLoopback } = identity;
  const transaction = { ...auth, identity };
  const { handle, headers } = await api.beginConsent(transaction);
  const clearCookie = retry?.get("Set-Cookie");
  if (clearCookie) headers.append("Set-Cookie", clearCookie);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Referrer-Policy", "strict-origin");
  headers.set("Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; " +
    "font-src 'self'; form-action 'self'" + (isIPv6(redirectOrigin) ? "" : " " + redirectOrigin));
  const offline = auth.scope.includes("offline_access");
  const html = `<!doctype html>
<html lang="en" class="lazy-theme"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect an MCP client · lazy-read</title>
<style>
  ${tokens}
  ${fonts}
  ${base}
  ${components}
  main { margin: auto; padding: 6vh 1.25rem; max-width: 32rem; overflow-wrap: anywhere }
  .lazy-wordmark { font-size: 1.65rem }
  .lazy-heading, form { margin-top: 1.25rem }
  .lazy-heading, .lazy-field-group { margin-bottom: 1rem }
  p + p { margin-top: .5rem }
  h2 { margin-top: 1.25rem }
  ul { padding-left: 1.25rem }
  li { margin-block: .75rem }
  .permission { display: flex; align-items: baseline; gap: .6rem; margin-bottom: 1.25rem }
  .permission input { flex: none; width: 1.1rem; height: 1.1rem }
  code { color: var(--lazy-color-muted); font-size: var(--lazy-text-small) }
</style></head>
<body><main>
<div class="lazy-wordmark">lazy-read<span>.</span></div>
<h1 class="lazy-heading">Connect <bdi>${escape(name)}</bdi>?</h1>
${clientDomain
  ? `<p>Verified client domain <strong>${escape(clientDomain)}</strong></p>`
  : "<p><strong>Unverified name.</strong> This client chose its own name.</p>"}
<p>Client reference ${await clientReference(auth.clientId)}</p>
<p>Send the authorization response to <strong>${escape(redirectOrigin)}</strong></p>
${redirectIsLoopback ? "<p><strong>Local app.</strong> Any app on this device could receive the response. Continue only if you started this connection.</p>" : ""}
<h2 class="lazy-title">What this client can do</h2>
<ul>
<li>See titles, publisher domains, estimated time remaining and private reader links for your Cloud Inbox. <code>queue:read</code></li>
<li>Save public links and return saved articles from Archive to Inbox. <code>articles:save</code></li>
${offline ? "<li>Stay connected between visits. <code>offline_access</code></li>" : ""}
</ul>
<p>Approving replaces any previous connection for this client only. You can revoke access in Settings. Your password stays with lazy-read.</p>
<form action="/oauth/authorize" method="post">
<input type="hidden" name="handle" value="${escape(handle)}">
<div class="permission">
<input id="priorities" name="priorities" type="checkbox" value="write" autocomplete="off">
<label for="priorities">Also allow this client to add, remove and reorder items in Up next when I ask.
This keeps the articles in Inbox. <code>priorities:write</code></label>
</div>
<div class="lazy-field-group">
<label class="lazy-label" for="password">Owner password</label>
<input class="lazy-field" type="password" id="password" name="password" autocomplete="current-password" required
  ${retry ? 'aria-invalid="true" aria-describedby="password-error"' : ""}>
${retry ? '<p class="lazy-error" role="alert" id="password-error">Incorrect password. Try again.</p>' : ""}
</div>
<div class="lazy-choices">
<button class="lazy-button lazy-button--primary" name="decision" value="approve">Allow access</button>
<button class="lazy-button" name="decision" value="deny" formnovalidate>Cancel</button>
</div>
</form>
</main></body></html>`;
  return new Response(html, { headers, status: retry ? 401 : 200 });
}
