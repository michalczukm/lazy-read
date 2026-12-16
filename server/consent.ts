import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import tokens from "@lazy/theme/tokens.css?inline";

export async function showConsent(api: OAuthHelpers, auth: AuthRequest, retry?: Headers) {
  const { handle, headers } = await api.beginConsent(auth);
  const clearCookie = retry?.get("Set-Cookie");
  if (clearCookie) headers.append("Set-Cookie", clearCookie);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Referrer-Policy", "strict-origin");
  headers.set("Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; " +
    "form-action 'self' https://chatgpt.com");
  const offline = auth.scope.includes("offline_access");
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect ChatGPT · lazy-read</title>
<style>
  ${tokens}
  body { margin: auto; padding: 6vh 1.25rem; max-width: 29rem; font: 1rem/1.5 system-ui; color: var(--lazy-color-ink); background: var(--lazy-color-bg) }
  h1 { line-height: 1.2; letter-spacing: -.035em }
  ul { padding-left: 1.25rem }
  li { margin-block: .75rem }
  code { color: var(--lazy-color-muted) }
  input, button { box-sizing: border-box; padding: .75rem 1rem; min-height: var(--lazy-control-size); border-radius: var(--lazy-radius-control); color: inherit; font: inherit }
  input { display: block; margin: .25rem 0 1rem; width: 100%; border: 1px solid var(--lazy-color-muted); background: inherit }
  button { border: none; background: var(--lazy-color-soft); font-weight: 600; cursor: pointer }
  button[value=approve] { background: var(--lazy-color-ink); color: var(--lazy-color-bg) }
  [role=alert] { color: var(--lazy-color-error) }
  :focus-visible { outline: 3px solid var(--lazy-color-accent); outline-offset: 4px }
</style></head>
<body><main>
<strong>lazy-read</strong>
<h1>Connect ChatGPT?</h1>
<p>ChatGPT at <strong>chatgpt.com</strong> will be able to</p>
<ul>
<li>See titles, publisher domains, reading times and private reader links for articles in your queue. <code>queue:read</code></li>
<li>Save public links and return saved articles from the archive to your queue. <code>articles:save</code></li>
${offline ? "<li>Stay connected between visits. <code>offline_access</code></li>" : ""}
</ul>
<p>You can disconnect in Settings. Your password stays with lazy-read.</p>
<form action="/oauth/authorize" method="post">
<input type="hidden" name="handle" value="${handle}">
${retry ? '<p role="alert">Incorrect password. Try again.</p>' : ""}
<label>Owner password<input type="password" name="password" autocomplete="current-password" required></label>
<button name="decision" value="approve">Allow access</button>
<button name="decision" value="deny" formnovalidate>Cancel</button>
</form>
</main></body></html>`;
  return new Response(html, { headers, status: retry ? 401 : 200 });
}
