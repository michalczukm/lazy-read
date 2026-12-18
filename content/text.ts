import type { Reading } from "../shared";

export const maxMetadataLength = 16_384;
export const maxLanguageLength = 256;
export const maxReadingBytes = 1_500_000;

export function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function hasArticleText(html: string) {
  return !!html.replace(/<[^>]+>/g, "").trim();
}

const maxImagePathLength = `/api/media/${"0".repeat(36)}/${Number.MAX_SAFE_INTEGER}/0`.length;

export function portableBytes(reading: Reading) {
  let bytes = new TextEncoder().encode(JSON.stringify(reading)).length;
  for (const path of reading.images) {
    // One entry in images plus each use in the HTML will grow on transfer.
    const uses = reading.html.split(`<img src="${path}"`).length;
    bytes += uses * Math.max(0, maxImagePathLength - path.length);
  }
  return bytes;
}
