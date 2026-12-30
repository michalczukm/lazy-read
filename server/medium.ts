import { DOMParser } from "linkedom";
import { readResponse, type FetchSource } from "../content/response";
import { escapeText } from "../content/text";

export async function mediumArticle(
  url: URL, blocked: Response, maxBytes: number, signal: AbortSignal, fetchSource: FetchSource,
): Promise<Response> {
  let feedUrl = url.origin + "/feed";
  if (url.hostname === "medium.com") {
    const publisher = url.pathname.match(/^\/(@?[\w.-]+)\/[^/]+-[a-f0-9]+$/)?.[1];
    if (!publisher) return blocked;
    feedUrl += "/" + publisher;
  } else {
    if (!/^\/[^/]+-[a-f0-9]+$/.test(url.pathname)) return blocked;
    if (!url.hostname.endsWith(".medium.com")) {
      // Cloudflare names Medium in the block page even on a publication's custom domain.
      const page = await readResponse(url, blocked, ["text/html"], maxBytes, 403);
      const medium = /data-translate="unable_to_access">[^<]*<\/span>\s*medium\.com\s*<\/h2>/i;
      if (!page || !medium.test(new TextDecoder().decode(page.bytes))) return blocked;
    }
  }
  void blocked.body?.cancel();

  const feed = await fetchSource(feedUrl, ["text/xml", "application/rss+xml", "application/xml"], maxBytes, signal);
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
