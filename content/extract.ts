import Defuddle from "defuddle";
import { parseHTML } from "linkedom";
import type { Reading } from "../shared";
import { collectImages, favicon, localImagePath } from "./images";
import { publicUrl } from "../server/url";
import { prepareFigures } from "./figures";
import { sanitize } from "./markup";
import { hasArticleText, maxLanguageLength, maxMetadataLength, maxReadingBytes, portableBytes, readingMinutes } from "./text";
import type { FetchSource } from "./response";

function declaredIcon(document: ReturnType<typeof parseHTML>["document"], url: string) {
  for (const link of document.head.querySelectorAll('link[rel~="icon" i],link[rel="apple-touch-icon" i]')) {
    const href = link.getAttribute("href");
    if (!href || !URL.canParse(href, url)) continue;
    const icon = publicUrl(new URL(href, url).href);
    if (icon && icon.href !== new URL("/favicon.ico", url).href) return icon.href;
  }
}

export async function discoverIcon(origin: string, fetchSource: FetchSource) {
  const signal = AbortSignal.timeout(5_000);
  const icon = await favicon(origin + "/favicon.ico", fetchSource, signal).catch(() => null);
  if (icon) return icon;
  // Old saves lack the article head. Only follow a blog index linked from the public homepage.
  for (const path of ["/", "/blog/"]) {
    const { bytes, url } = await fetchSource(origin + path, ["text/html"], 1_000_000, signal);
    const { document } = parseHTML(new TextDecoder().decode(bytes));
    const source = declaredIcon(document, url);
    if (source) return favicon(source, fetchSource, signal);
    if (!document.querySelector('a[href="/blog"],a[href="/blog/"]')) break;
  }
  return null;
}

function frameBlocked(headers: Headers) {
  const csp = headers.get("content-security-policy") || "";
  const restrictions = csp.matchAll(/(?:^|[;,])\s*frame-ancestors\s+([^;,]+)/gi);
  for (const [, sources] of restrictions) {
    if (!sources.split(/\s+/).some(source => source === "*" || source === "https:")) return true;
  }
  return /\b(deny|sameorigin)\b/i.test(headers.get("x-frame-options") || "");
}

function charset(headers: Headers, bytes: Uint8Array) {
  const declaration = /;\s*charset\s*=\s*["']?([^\s;"']+)/i;
  const header = headers.get("content-type")?.match(declaration)?.[1];
  if (header) return header;
  const { document } = parseHTML(new TextDecoder().decode(bytes.subarray(0, 1024)));
  return document.querySelector("meta[charset]")?.getAttribute("charset") ||
    document.querySelector('meta[http-equiv="content-type" i]')?.getAttribute("content")?.match(declaration)?.[1];
}

export async function extract(source: string, fetchSource: FetchSource, save?: Parameters<typeof collectImages>[3]) {
  const { url, headers, bytes } = await fetchSource(source, ["text/html", "application/xhtml+xml"], 2_000_000);
  const decoder = new TextDecoder(charset(headers, bytes), { fatal: true, ignoreBOM: false });
  const { document } = parseHTML(decoder.decode(bytes));
  const iconUrl = declaredIcon(document, url);
  const content = document.querySelector("article,main") || document.body;
  const prompt = /(?:sign in|log in|subscribe|register) (?:now )?to (?:read|continue|keep reading|unlock|access)/i;
  if (prompt.test(content.textContent) || content.querySelector('input[type="password"]')) {
    throw new Error("Restricted article");
  }
  prepareFigures(document);
  const article = new Defuddle(document, {
    url,
    useAsync: false,
    // Defuddle's boilerplate patterns also discard short ordered lists.
    removeContentPatterns: false,
  }).parse();
  const { document: clean } = parseHTML(`<html><body>${article.content}</body></html>`);
  const first = clean.body.querySelector("p,h1,h2,h3,ul,ol,pre,blockquote");
  if (first?.matches("h1,h2,h3")) {
    const heading = first.textContent.trim().toLowerCase();
    const title = article.title.toLowerCase();
    const prefix = title.match(/^[^:]+:\s+/)?.[0];
    if (heading === title || (prefix && heading === prefix + title)) first.remove();
  }
  const { html, imageUrls, order } = sanitize(clean.body, url);
  const title = article.title.slice(0, maxMetadataLength);
  const reading: Reading = {
    language: article.language.slice(0, maxLanguageLength),
    byline: article.author.slice(0, maxMetadataLength),
    frameBlocked: frameBlocked(headers),
    html,
    images: [],
  };
  if (!clean.body.querySelector("p,li,pre,blockquote") || !clean.body.textContent.trim()) {
    throw new Error("No article text");
  }
  const blocked = save ? await collectImages(reading, imageUrls, fetchSource, save, order) : false;
  if (!hasArticleText(reading.html)) throw new Error("No article text");
  // Leave room for metadata and URLs within D1's 2,000,000-byte row limit.
  if (portableBytes(reading) > maxReadingBytes) throw new Error("Article too large");
  return { title, minutes: readingMinutes(article.wordCount), reading, html, imageUrls, blocked, iconUrl };
}

export async function deviceCopy(source: string, fetchSource: FetchSource) {
  const images: Record<string, Blob> = {};
  const { title, minutes, reading, html, imageUrls, blocked, iconUrl } = await extract(source, fetchSource, async (index, bytes, type) => {
    const path = localImagePath(index);
    images[path] = new Blob([bytes], { type });
    return path;
  });
  let fingerprint;
  if (imageUrls.length) {
    const source = new TextEncoder().encode(JSON.stringify([title, html, imageUrls]));
    const digest = await crypto.subtle.digest("SHA-256", source);
    fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  const copy = { reading, images, missingImages: reading.images.length < imageUrls.length };
  const icon = iconUrl ? await favicon(iconUrl, fetchSource, AbortSignal.timeout(2500)).catch(() => null) : null;
  return { title, minutes, copy, icon, fingerprint, blocked, template: imageUrls.length ? html : undefined };
}
