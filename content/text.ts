import type { Reading } from "../shared";
import { maxImagePathLength } from "./images";

export const maxMetadataLength = 16_384;
export const maxLanguageLength = 256;
export const maxReadingBytes = 1_500_000;

export function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function hasArticleText(html: string) {
  return !!html.replace(/<[^>]+>/g, "").trim();
}

export function readingMinutes(words: number) {
  return Math.max(1, Math.ceil(words / 220));
}

export const readingBlocks = "p,h1,h2,h3,h4,h5,h6,li,pre,figure,table,blockquote";

type ReadingNode = {
  textContent: string | null;
  firstChild: ReadingNode | null;
  nextSibling: ReadingNode | null;
  parentNode: ReadingNode | null;
};

function wordsIn(node: ReadingNode): number {
  if (!node.firstChild) return node.textContent?.match(/\S+/g)?.length ?? 0;
  let words = 0;
  for (let child: ReadingNode | null = node.firstChild; child; child = child.nextSibling) words += wordsIn(child);
  return words;
}

export function minutesFrom(root: ReadingNode, start?: ReadingNode) {
  if (!start) return null;
  let words = wordsIn(start);
  for (let level: ReadingNode | null = start; level && level !== root; level = level.parentNode) {
    for (let node = level.nextSibling; node; node = node.nextSibling) words += wordsIn(node);
  }
  return readingMinutes(words);
}

export function portableBytes(reading: Reading) {
  let bytes = new TextEncoder().encode(JSON.stringify(reading)).length;
  for (const path of reading.images) {
    // One entry in images plus each use in the HTML will grow on transfer.
    const uses = reading.html.split(`<img src="${path}"`).length;
    bytes += uses * Math.max(0, maxImagePathLength - path.length);
  }
  return bytes;
}
