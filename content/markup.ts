import { parseHTML } from "linkedom";
import { publicUrl } from "../server/url";
import { maxImages } from "./images";
import { escapeText } from "./text";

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

export function sanitizeCopy(html: string, images: string[], base: string) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  return sanitize(document.body, base, images).html;
}

export function sanitize(body: MarkupNode, base: string, images?: string[]) {
  const imageUrls: string[] = [];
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
        const path = /^\/(?:local-media|api\/media\/[a-f0-9-]+\/\d+)\/\d+$/;
        return path.test(raw) && images.includes(raw) ? `<img src="${raw}" alt="${alt}">` : alt;
      }
      const src = resolve(raw);
      if (!src) return alt;
      src.hash = "";
      let index = imageUrls.indexOf(src.href);
      if (index < 0) {
        if (imageUrls.length >= maxImages) return alt;
        index = imageUrls.push(src.href) - 1;
      }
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
  return { html: render(body), imageUrls };
}
