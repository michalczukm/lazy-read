import { DOMParser, parseHTML } from "linkedom";
import { readResponse } from "../content/response";
import { escapeText } from "../content/text";
import { publicUrl } from "./url";

export async function mediumArticle(
  url: URL, blocked: Response, maxBytes: number, request: (url: URL, types: string[]) => Promise<Response>,
): Promise<Response> {
  let path = "/feed";
  if (url.hostname === "medium.com") {
    const publisher = url.pathname.match(/^\/(@?[\w.-]+)\/[^/]+-[a-f0-9]+$/)?.[1];
    if (!publisher) return blocked;
    path += "/" + publisher;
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

  const feedUrl = publicUrl(url.origin + path);
  if (!feedUrl) throw new Error("Invalid feed URL");
  const types = ["text/xml", "application/rss+xml", "application/xml"];
  const feed = await readResponse(feedUrl, await request(feedUrl, types), types, maxBytes);
  if (!feed) throw new Error("Feed unavailable");
  const xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(feed.bytes);
  // Linkedom closes a truncated feed mid-article and exposes the fragment as a complete entry.
  if (!/<\/item>\s*<\/channel>\s*<\/rss>\s*$/.test(xml)) throw new Error("Incomplete feed");
  const document = new DOMParser().parseFromString(xml, "text/xml");
  for (const item of document.querySelectorAll("rss > channel > item")) {
    // Medium appends a different source query to each RSS link.
    if (item.querySelector(":scope > link")?.textContent?.split("?")[0] !== url.origin + url.pathname) continue;
    const title = item.querySelector(":scope > title")?.textContent;
    const body = item.querySelector(":scope > content\\:encoded")?.textContent;
    if (!title || !body || item.querySelector("item")) break;
    const { document: article } = parseHTML(`<html><body>${body}</body></html>`);
    const preview = /continue reading on medium\s*»?\s*$|become a member to read/i;
    if (preview.test(article.body.textContent)) break;
    const html = `<html><head><title>${escapeText(title)}</title></head><body><article>${body}</article></body></html>`;
    return new Response(html, {
      headers: { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
    });
  }
  throw new Error("Article unavailable in feed");
}
