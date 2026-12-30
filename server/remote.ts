import { isIP } from "node:net";
import { DOMParser } from "linkedom";
import { readResponse } from "../content/response";
import { escapeText } from "../content/text";
import { publicUrl } from "./url";

function publicAddress(address: string) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(address) !== 6 || address.includes("%")) return false;
  const [first, second] = address.split(":");
  const a = parseInt(first, 16);
  const b = parseInt(second || "0", 16);
  return a >= 0x2000 && a < 0x3fff && a !== 0x2002 &&
    !(a === 0x2001 && (b < 0x0200 || b === 0x0db8));
}

type DnsAnswer = { Status: number; Answer?: { type: number; data: string }[] };

async function resolve(host: string, type: string, signal: AbortSignal) {
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", host);
  url.searchParams.set("type", type);
  const response = await fetch(url, {
    headers: { Accept: "application/dns-json" },
    redirect: "manual",
    signal,
  });
  if (response.status !== 200) throw new Error("DNS unavailable");
  const { Status, Answer } = await response.json<DnsAnswer>();
  if (Status !== 0) throw new Error("DNS lookup failed");
  return (Answer || []).filter(record => record.type === 1 || record.type === 28);
}

async function netflixArticle(url: URL, maxBytes: number, signal: AbortSignal): Promise<Response> {
  const feedUrl = url.origin + "/feed";
  const feed = await fetchRemote(feedUrl, ["text/xml", "application/rss+xml", "application/xml"], maxBytes, signal);
  if (feed.url !== feedUrl) throw new Error("Unexpected feed URL");
  const xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(feed.bytes);
  // Linkedom closes a truncated feed mid-article and exposes the fragment as a complete entry.
  if (!xml.trimEnd().endsWith("</rss>")) throw new Error("Incomplete feed");
  const document = new DOMParser().parseFromString(xml, "text/xml");
  for (const item of document.querySelectorAll("channel > item")) {
    // Medium appends a different source query to each RSS link.
    if (item.querySelector("link")?.textContent?.split("?")[0] !== url.origin + url.pathname) continue;
    const title = item.querySelector("title")?.textContent;
    const body = item.getElementsByTagName("content:encoded")[0]?.textContent;
    if (!title || !body) break;
    const html = `<html><head><title>${escapeText(title)}</title></head><body><article>${body}</article></body></html>`;
    return new Response(html, {
      headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
    });
  }
  throw new Error("Article unavailable in feed");
}

export async function fetchRemote(
  source: string, types: string[], maxBytes: number, signal = AbortSignal.timeout(10_000),
) {
  let url = publicUrl(source);
  for (let hop = 0; hop <= 3 && url; hop++) {
    const records = (await Promise.all([
      resolve(url.hostname, "A", signal),
      resolve(url.hostname, "AAAA", signal),
    ])).flat();
    if (!records.length || records.some(record => !publicAddress(record.data))) break;

    let response = await fetch(url, {
      headers: { Accept: types.join(", ") },
      cache: "no-store",
      redirect: "manual",
      signal,
    });
    if (response.status === 403 && types.includes("text/html") && url.hostname === "netflixtechblog.com" &&
        /^\/[^/]+-[a-f0-9]{12}$/.test(url.pathname)) {
      void response.body?.cancel();
      response = await netflixArticle(url, maxBytes, signal);
    }
    const result = await readResponse(url, response, types, maxBytes);
    if (result) return result;
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = publicUrl(new URL(location, url).href);
  }
  throw new Error("Page unavailable");
}
