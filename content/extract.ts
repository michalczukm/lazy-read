import Defuddle from "defuddle";
import { parseHTML } from "linkedom";
import type { Reading } from "../shared";
import { collectImages, localImagePath } from "./images";
import { diagrams } from "./diagrams";
import { prepareFigures } from "./figures";
import { sanitize } from "./markup";
import { hasArticleText, maxLanguageLength, maxMetadataLength, maxReadingBytes, portableBytes, readingMinutes } from "./text";
import type { FetchSource } from "./response";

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
  const content = document.querySelector("article,main") || document.body;
  const prompt = /(?:sign in|log in|subscribe|register) (?:now )?to (?:read|continue|keep reading|unlock|access)/i;
  if (prompt.test(content.textContent) || content.querySelector('input[type="password"]')) {
    throw new Error("Restricted article");
  }
  const drawings = save ? diagrams(document) : undefined;
  const description = prepareFigures(document);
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
  const { html: sanitized, sources, order } = sanitize(clean.body, url, undefined, drawings);
  const html = sanitized.replaceAll(`<strong>${description}</strong>`, "<strong data-description>Image description</strong>")
    .replaceAll(description, "Image description");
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
  const blocked = save ? await collectImages(reading, sources, fetchSource, save, order) : false;
  if (!hasArticleText(reading.html)) throw new Error("No article text");
  // Leave room for metadata and URLs within D1's 2,000,000-byte row limit.
  if (portableBytes(reading) > maxReadingBytes) throw new Error("Article too large");
  return { title, minutes: readingMinutes(article.wordCount), reading, html, sources, blocked };
}

export async function deviceCopy(source: string, fetchSource: FetchSource) {
  const images: Record<string, Blob> = {};
  const { title, minutes, reading, html, sources, blocked } = await extract(source, fetchSource, async (index, bytes, type) => {
    const path = localImagePath(index);
    images[path] = new Blob([bytes], { type });
    return path;
  });
  let fingerprint;
  if (sources.length) {
    const source = new TextEncoder().encode(JSON.stringify([title, html, sources]));
    const digest = await crypto.subtle.digest("SHA-256", source);
    fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
  }
  const charts = sources.flatMap((source, index) => typeof source === "string" ? [] : [{ index, svg: source.svg }]);
  const copy = { reading, images, missingImages: reading.images.length < sources.length };
  return { title, minutes, copy, charts, fingerprint, blocked, template: sources.length ? html : undefined };
}
