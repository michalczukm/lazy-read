import type { Reading } from "../shared";
import type { FetchSource } from "./response";

export const maxImageBytes = 1_500_000;
export const maxTotalBytes = 6_000_000;
export const maxImages = 8;
export const imagePathPattern = /^\/(?:local-media|api\/media\/[a-f0-9-]+\/\d+)\/\d+$/;

export function localImagePath(index: number) {
  return "/local-media/" + index;
}

export function cloudImagePath(key: string) {
  return "/api/media/" + key;
}

export const maxImagePathLength = cloudImagePath(`${"0".repeat(36)}/${Number.MAX_SAFE_INTEGER}/${maxImages - 1}`).length;

function jpeg(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length) return false;
    const size = view.getUint16(offset);
    if (size < 2 || offset + size >= bytes.length - 2) return false;
    if (marker >= 0xc0 && marker <= 0xc2) {
      frame = size >= 11 && view.getUint16(offset + 3) > 0 && view.getUint16(offset + 5) > 0;
    }
    if (marker === 0xda) return frame && size >= 8;
    offset += size;
  }
  return false;
}

const signatures: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/png": bytes => bytes.length > 57 && String.fromCharCode(...bytes.subarray(0, 8)) === "\x89PNG\r\n\x1a\n" &&
    String.fromCharCode(...bytes.subarray(12, 16)) === "IHDR" &&
    bytes.subarray(16, 20).some(Boolean) && bytes.subarray(20, 24).some(Boolean) &&
    String.fromCharCode(...bytes.subarray(-8, -4)) === "IEND",
  "image/jpeg": jpeg,
  "image/webp": bytes => /^RIFF[\s\S]{4}WEBPVP8[ LX]$/.test(String.fromCharCode(...bytes.subarray(0, 16))) &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(4, true) === bytes.length - 8,
  "image/gif": bytes => /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6))) &&
    bytes.includes(0x2c, 13) && bytes.at(-1) === 0x3b,
};

export function validImage(type: string, bytes: Uint8Array, limit = maxImageBytes) {
  return bytes.length >= 20 && bytes.length <= limit && Object.hasOwn(signatures, type) && signatures[type](bytes);
}

export async function favicon(source: string, fetchSource: FetchSource, signal = AbortSignal.timeout(5_000)) {
  const types = ["image/x-icon", "image/vnd.microsoft.icon", "image/svg+xml", ...Object.keys(signatures)];
  const { bytes, type } = await fetchSource(source, types, 128 * 1024, signal);
  if (type === "image/svg+xml") {
    // Extract the embedded PNG without displaying or executing publisher SVG markup.
    const data = new TextDecoder().decode(bytes).match(/\bhref=["']data:image\/png;base64,([A-Za-z0-9+/=]+)["']/i)?.[1];
    if (!data) return null;
    const png = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return validImage("image/png", png) ? new Blob([png], { type: "image/png" }) : null;
  }
  // Some publishers serve PNG favicons as image/x-icon.
  const format = type.endsWith("icon") ? "image/png" : type;
  if (validImage(format, bytes)) return new Blob([bytes], { type: format });
  if (bytes.length >= 22 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) {
    const count = bytes[4] + 256 * bytes[5];
    if (count && 6 + count * 16 < bytes.length) return new Blob([bytes], { type: "image/x-icon" });
  }
  return null;
}

export function imageBudget() {
  let remaining = maxTotalBytes;
  return (type: string, bytes: Uint8Array) => {
    if (bytes.length > remaining || !validImage(type, bytes)) return false;
    remaining -= bytes.length;
    return true;
  };
}

export async function collectImages(
  reading: Reading, urls: string[], fetchSource: FetchSource,
  save: (index: number, bytes: Uint8Array<ArrayBuffer>, type: string) => Promise<string>, order: number[],
) {
  const sources: string[] = [];
  const deadline = AbortSignal.timeout(10_000);
  const pending = order.values();
  let remaining = maxTotalBytes;
  let blocked = false;
  async function download() {
    for (const index of pending) {
      if (deadline.aborted || !remaining) break;
      try {
        const { bytes, type } = await fetchSource(urls[index], Object.keys(signatures), Math.min(maxImageBytes, remaining), deadline);
        if (bytes.length > remaining || !validImage(type, bytes)) continue;
        remaining -= bytes.length;
        sources[index] = await save(index, bytes, type);
      } catch (error) {
        if (error instanceof TypeError) blocked = true;
      }
    }
  }
  await Promise.all([download(), download()]);
  applyImages(reading, sources);
  return blocked;
}

export function applyImages(reading: Reading, sources: string[]) {
  reading.images = sources.filter(Boolean);
  let missing = false;
  reading.html = reading.html.replace(/<span data-image="(\d+)">([^<]*)<\/span>/g, (_, index, alt) => {
    if (sources[index]) return `<img src="${sources[index]}" alt="${alt}">`;
    missing = true;
    return alt;
  });
  return missing;
}
