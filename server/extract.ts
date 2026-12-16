import Defuddle from "defuddle";
import { parseHTML } from "linkedom";
import type { Reading } from "../shared";
import { publicUrl } from "./url";
import { maxImages } from "./images";
import { fetchRemote } from "./remote";

type MarkupNode = {
  nodeType: number
  localName: string
  textContent: string
  childNodes: MarkupNode[]
  getAttribute(name: string): string | null
}

const tags = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code", "kbd",
  "ul", "ol", "li", "dl", "dt", "dd", "figure", "figcaption", "em", "i", "b", "strong",
  "sub", "sup", "s", "del", "mark", "caption", "tbody", "thead", "tr", "td", "th",
]);
const skip = new Set([
  "script", "style", "svg", "math", "iframe", "object", "form", "nav", "aside", "template",
]);

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function sanitize(body: MarkupNode, base: string) {
  const imageUrls: string[] = [];
  function resolve(value: string | null) {
    return value && URL.canParse(value, base) ? publicUrl(new URL(value, base).href) : null;
  }

  function render(node: MarkupNode): string {
    if (node.nodeType === 3) return escape(node.textContent);
    const tag = node.localName;
    if (node.nodeType !== 1 || skip.has(tag)) return "";
    if (tag === "br" || tag === "hr") return `<${tag}>`;
    if (tag === "img") {
      const alt = escape(node.getAttribute("alt") || "");
      const src = resolve(node.getAttribute("src"));
      if (!src) return alt;
      src.hash = "";
      let index = imageUrls.indexOf(src.href);
      if (index < 0) {
        if (imageUrls.length >= maxImages) return alt;
        index = imageUrls.push(src.href) - 1;
      }
      return `<span data-image="${index}">${alt}</span>`;
    }
    const content = node.childNodes.map(render).join("");
    if (tag === "table") {
      const label = node.childNodes.find(child => child.localName === "caption")?.textContent.trim() || "Table";
      return `<div role="region" aria-label="${escape(label)}" tabindex="0"><table>${content}</table></div>`;
    }
    if (tag === "a") {
      const url = resolve(node.getAttribute("href"));
      if (url) return `<a href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">${content}</a>`;
    }
    return tags.has(tag) ? `<${tag}>${content}</${tag}>` : content;
  }
  return { html: render(body), imageUrls };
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

export async function extract(source: string) {
  const { url, headers, bytes } = await fetchRemote(source, ["text/html", "application/xhtml+xml"], 2_000_000);
  const decoder = new TextDecoder(charset(headers, bytes), { fatal: true, ignoreBOM: false });
  const { document } = parseHTML(decoder.decode(bytes));
  const content = document.querySelector("article,main") || document.body;
  const prompt = /(?:sign in|log in|subscribe|register) (?:now )?to (?:read|continue|keep reading|unlock|access)/i;
  if (prompt.test(content.textContent) || content.querySelector('input[type="password"]')) {
    throw new Error("Restricted article");
  }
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
  const { html, imageUrls } = sanitize(clean.body, url);
  const reading: Reading = {
    language: article.language,
    byline: article.author,
    frameBlocked: frameBlocked(headers),
    html,
    images: [],
  };
  if (!clean.body.querySelector("p,li,pre,blockquote") || !clean.body.textContent.trim()) {
    throw new Error("No article text");
  }
  return { title: article.title, minutes: Math.max(1, Math.ceil(article.wordCount / 220)), reading, imageUrls };
}
