import { parseHTML } from "linkedom";
import { publicUrl } from "../server/url";
import type { Reading } from "../shared";
import { imagePathPattern, maxImages } from "./images";
import { escapeText, hasArticleText } from "./text";

type MarkupNode = {
  nodeType: number
  localName?: string
  textContent: string | null
  childNodes: ArrayLike<MarkupNode>
  getAttribute?(name: string): string | null
}

const tags = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code", "kbd",
  "ul", "ol", "li", "dl", "dt", "dd", "figure", "figcaption", "em", "i", "b", "strong",
  "sub", "sup", "s", "del", "mark", "caption", "tbody", "thead", "tr", "td", "th",
]);
const skip = new Set([
  "script", "style", "svg", "math", "iframe", "object", "form", "nav", "aside", "template",
]);

function escapeAttribute(text: string) {
  return escapeText(text).replaceAll('"', "&quot;");
}

export function sanitizeReading(reading: Reading, base: string) {
  const { document } = parseHTML(`<html><body>${reading.html}</body></html>`);
  reading.html = sanitize(document.body, base, reading.images).html;
  return hasArticleText(reading.html) && reading.images.every(path => reading.html.includes(`<img src="${path}"`));
}

export function sanitize(body: MarkupNode, base: string, images?: string[]) {
  const candidates = new Map<string, number>();
  const figures = new Set<number>();
  function resolve(value: string | null) {
    return value && URL.canParse(value, base) ? publicUrl(new URL(value, base).href) : null;
  }

  function render(node: MarkupNode): string {
    if (node.nodeType === 3) return escapeText(node.textContent || "");
    const tag = node.localName;
    if (node.nodeType !== 1 || !tag || !node.getAttribute || skip.has(tag)) return "";
    if (tag === "br" || tag === "hr") return `<${tag}>`;
    if (tag === "img") {
      const alt = escapeAttribute(node.getAttribute("alt") || "");
      const raw = node.getAttribute("src") || "";
      if (images) {
        return imagePathPattern.test(raw) && images.includes(raw) ? `<img src="${raw}" alt="${alt}">` : alt;
      }
      const src = resolve(raw);
      if (!src) return alt;
      src.hash = "";
      const figure = /\b(chart|graph|diagram|figure|infographic|plot)\b/i.test(alt) ||
        src.hostname === "public.flourish.studio";
      let index = candidates.get(src.href);
      if (index === undefined) {
        if (candidates.size >= maxImages && (!figure || figures.size >= maxImages)) return alt;
        index = candidates.size;
        candidates.set(src.href, index);
      }
      if (figure && figures.size < maxImages) figures.add(index);
      return `<span data-image="${index}">${alt}</span>`;
    }
    const children = Array.from(node.childNodes);
    const content = children.map(render).join("");
    if (tag === "table") {
      const label = children.find(child => child.localName === "caption")?.textContent?.trim() || "Table";
      return `<div role="region" aria-label="${escapeAttribute(label)}" tabindex="0"><table>${content}</table></div>`;
    }
    if (tag === "a") {
      const url = resolve(node.getAttribute("href"));
      if (url) return `<a href="${escapeAttribute(url.href)}" target="_blank" rel="noopener noreferrer">${content}</a>`;
    }
    return tags.has(tag) ? `<${tag}>${content}</${tag}>` : content;
  }
  let html = render(body);
  const urls = [...candidates.keys()];
  const ranked = [...figures];
  for (let i = 0; i < urls.length && ranked.length < maxImages; i++) {
    if (!figures.has(i)) ranked.push(i);
  }
  // Download charts first but keep local image paths in document order for repairs.
  const slots = [...ranked].sort((a, b) => a - b);
  if (urls.length > maxImages) {
    html = html.replace(/<span data-image="(\d+)">([^<]*)<\/span>/g, (_, index, alt) => {
      const slot = slots.indexOf(Number(index));
      return slot < 0 ? alt : `<span data-image="${slot}">${alt}</span>`;
    });
  }
  return { html, imageUrls: slots.map(i => urls[i]), order: ranked.map(i => slots.indexOf(i)) };
}
