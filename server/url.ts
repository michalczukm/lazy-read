const maxUrlLength = 8192;
const domain = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/;
const local = /\.(localhost|local|internal|lan|home|corp|arpa|onion)$/;

export function publicUrl(input: unknown): URL | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (text.length > maxUrlLength || !/^https:\/\/[^/]/i.test(text) || /[\s\\\x00-\x1f\x7f]/.test(text)) return null;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.href.length > maxUrlLength || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.$/, "");
  if (host.length > 253 || !domain.test(host) || local.test(host)) return null;
  return url;
}

export function normalizedUrl(original: URL) {
  const url = new URL(original.href);
  url.hash = "";
  const tracker = /^(utm_(source|medium|campaign|term|content|id)|fbclid|gclid|msclkid)(=|$)/i;
  url.search = url.search.slice(1).split("&").filter(param => !tracker.test(param)).join("&");
  return url.href;
}
