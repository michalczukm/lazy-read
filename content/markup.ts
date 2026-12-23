import { parseHTML } from "linkedom";
import { publicUrl } from "../server/url";
import type { Diagram } from "./diagrams";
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
  "script", "style", "math", "iframe", "object", "form", "nav", "aside", "template",
]);

function escapeAttribute(text: string) {
  return escapeText(text).replaceAll('"', "&quot;");
}

export function sanitizeReading(reading: Reading, base: string) {
  const { document } = parseHTML(`<html><body>${reading.html}</body></html>`);
  reading.html = sanitize(document.body, base, reading.images).html;
  return hasArticleText(reading.html) && reading.images.every(path => reading.html.includes(`<img src="${path}"`));
}

export function sanitize(body: MarkupNode, base: string, images?: string[], diagrams?: Map<string, Diagram>) {
  const candidates = new Map<string | Diagram, number>();
  const figures = new Set<number>();
  function resolve(value: string | null) {
    return value && URL.canParse(value, base) ? publicUrl(new URL(value, base).href) : null;
  }

  function image(source: string | Diagram, alt: string, figure: boolean) {
    let index = candidates.get(source);
    if (index === undefined) {
      if (candidates.size >= maxImages && (!figure || figures.size >= maxImages)) return alt;
      index = candidates.size;
      candidates.set(source, index);
    }
    if (figure && figures.size < maxImages) figures.add(index);
    return `<span data-image="${index}"${typeof source === "string" ? "" : " data-diagram"}>${alt}</span>`;
  }

  function render(node: MarkupNode): string {
    if (node.nodeType === 3) return escapeText(node.textContent || "");
    const tag = node.localName;
    if (node.nodeType !== 1 || !tag || !node.getAttribute) return "";
    if (tag === "svg") {
      const diagram = diagrams?.get(node.getAttribute("id") || "");
      return diagram ? image(diagram, escapeAttribute(diagram.label), true) : "";
    }
    if (skip.has(tag)) return "";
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
      return image(src.href, alt, figure);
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
  const sources = [...candidates.keys()];
  const ranked = [...figures];
  for (let i = 0; i < sources.length && ranked.length < maxImages; i++) {
    if (!figures.has(i)) ranked.push(i);
  }
  // Download charts first but keep local image paths in document order for repairs.
  const slots = [...ranked].sort((a, b) => a - b);
  if (sources.length > maxImages) {
    html = html.replace(/<span data-image="(\d+)"( data-diagram)?>([^<]*)<\/span>/g, (_, index, marker, alt) => {
      const slot = slots.indexOf(Number(index));
      return slot < 0 ? alt : `<span data-image="${slot}"${marker ?? ""}>${alt}</span>`;
    });
  }
  return { html, sources: slots.map(i => sources[i]), order: ranked.map(i => slots.indexOf(i)) };
}
