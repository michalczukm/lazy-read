import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import tokens from "@lazy/theme/tokens.css?inline";
import fonts from "@lazy/theme/fonts.css?inline";
import base from "@lazy/theme/base.css?inline";
import components from "@lazy/theme/components.css?inline";

export async function showConsent(api: OAuthHelpers, auth: AuthRequest, retry?: Headers) {
  const { handle, headers } = await api.beginConsent(auth);
  const clearCookie = retry?.get("Set-Cookie");
  if (clearCookie) headers.append("Set-Cookie", clearCookie);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Referrer-Policy", "strict-origin");
  headers.set("Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; " +
    "font-src 'self'; form-action 'self' https://chatgpt.com");
  const offline = auth.scope.includes("offline_access");
  const html = `<!doctype html>
<html lang="en" class="lazy-theme"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect ChatGPT · lazy-read</title>
<style>
  ${tokens}
  ${fonts}
  ${base}
  ${components}
  main { margin: auto; padding: 6vh 1.25rem; max-width: 32rem }
  .lazy-wordmark { font-size: 1.65rem }
  .lazy-heading, form { margin-top: 1.25rem }
  .lazy-heading, .lazy-field-group { margin-bottom: 1rem }
  ul { padding-left: 1.25rem }
  li { margin-block: .75rem }
  code { color: var(--lazy-color-muted); font-size: var(--lazy-text-small) }
</style></head>
<body><main>
<div class="lazy-wordmark">lazy-read<span>.</span></div>
<h1 class="lazy-heading">Connect ChatGPT?</h1>
<p>Allow ChatGPT at <strong>chatgpt.com</strong> to</p>
<ul>
<li>See titles, publisher domains, reading times and private reader links for articles in your queue. <code>queue:read</code></li>
<li>Save public links and return saved articles from the archive to your queue. <code>articles:save</code></li>
${offline ? "<li>Stay connected between visits. <code>offline_access</code></li>" : ""}
</ul>
<p>You can disconnect in Settings. Your password stays with lazy-read.</p>
<form action="/oauth/authorize" method="post">
<input type="hidden" name="handle" value="${handle}">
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
