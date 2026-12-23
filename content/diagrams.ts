import type { parseHTML } from "linkedom";
import { maxImages } from "./images";
import { escapeText } from "./text";

type Page = ReturnType<typeof parseHTML>["document"];
type Shape = NonNullable<ReturnType<Page["querySelector"]>>;
export type Diagram = { svg: string, label: string };

// The chart depends on page-level colors, which are unavailable in an isolated image.
const colors = new Map([
  ["--bg", "#faf9f5"], ["--ink", "#141413"], ["--ink-2", "#4c4b45"],
  ["--line", "#14141338"], ["--line-soft", "#1414131c"], ["--fig-focal", "#c15f3c"],
  ["--viz-muted", "#65645e"], ["--viz-m1", "#3d3d3a"], ["--viz-b9", "#8e8c87"],
]);

const shapes = new Set(["g", "rect", "circle", "line", "path", "text"]);
const numbers = new Set(["x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "width", "height",
  "stroke-width", "font-size", "font-weight", "fill-opacity", "opacity", "rx", "ry"]);

function shape(node: Shape, depth = 0): string {
  const name = node.localName;
  if (!shapes.has(name) || depth > 12) return "";
  const attrs = [];
  for (const key of node.getAttributeNames()) {
    const value = node.getAttribute(key)!;
    if ((numbers.has(key) && /^-?[\d.]{1,12}$/.test(value)) ||
        (key === "d" && /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/.test(value)) ||
        (key === "transform" && /^(?:(?:translate|rotate|scale)\([0-9., -]+\) *)+$/.test(value)) ||
        (key === "stroke-dasharray" && /^[\d., ]+$/.test(value)) ||
        (key === "text-anchor" && /^(start|middle|end)$/.test(value)) ||
        ((key === "stroke-linecap" || key === "stroke-linejoin") && value === "round")) {
      attrs.push(`${key}="${value}"`);
    }
  }
  const style: string = node.getAttribute("style") ?? "";
  const styles = style.split(";").map(rule => rule.trim());
  for (const key of ["fill", "stroke"]) {
    const value = styles.find(rule => rule.startsWith(key + ":"))?.slice(key.length + 1).trim() || node.getAttribute(key);
    if (!value) continue;
    const color = colors.get(/^var\((--[\w-]+)\)$/.exec(value)?.[1] ?? "") ?? value;
    if (/^(#[a-f\d]{3,8}|[a-z]+)$/i.test(color)) attrs.push(`${key}="${color}"`);
  }
  const content = name === "text" ? escapeText(node.textContent || "") :
    name === "g" ? Array.from(node.children, child => shape(child, depth + 1)).join("") : "";
  return `<${name} ${attrs.join(" ")}>${content}</${name}>`;
}

export function diagrams(document: Page) {
  const result = new Map<string, Diagram>();
  for (const wrapper of document.querySelectorAll('figure [role="img"][aria-label]')) {
    if (result.size === maxImages) break;
    const label = wrapper.getAttribute("aria-label")!.trim();
    // Responsive charts ship both layouts. The narrow one keeps labels legible on a phone.
    const variants = wrapper.localName === "svg" ? [wrapper] : Array.from(wrapper.querySelectorAll("svg"));
    const width = (node: Shape) => Number(node.getAttribute("width"));
    const drawing = variants.filter(node => width(node) >= 240).sort((a, b) => width(a) - width(b))[0] ?? variants[0];
    if (!label || label.length > 4096 || !drawing) continue;
    if (drawing.querySelectorAll("*").length > 1000 || drawing.outerHTML.length > 100_000) continue;
    const box = drawing.getAttribute("viewBox")?.trim().split(/[ ,]+/).map(Number);
    if (!box || box.length !== 4 || !box.every(Number.isFinite)) continue;
    const [, , w, h] = box;
    if (w < 100 || h < 60 || w > 4096 || h > 4096) continue;
    const content = Array.from(drawing.children, child => shape(child)).join("");
    if (!content) continue;
    const scale = Math.min(3, 2048 / Math.max(w, h));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="${box.join(" ")}" font-family="sans-serif">${content}</svg>`;
    drawing.id = "diagram-" + crypto.randomUUID();
    result.set(drawing.id, { svg, label });
  }
  return result;
}
