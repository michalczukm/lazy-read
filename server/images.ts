import type { Reading } from "../shared";
import { fetchRemote } from "./remote";

export const maxImages = 8;

const signatures: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/png": bytes => String.fromCharCode(...bytes.subarray(0, 8)) === "\x89PNG\r\n\x1a\n" &&
    String.fromCharCode(...bytes.subarray(12, 16)) === "IHDR" &&
    String.fromCharCode(...bytes.subarray(-8, -4)) === "IEND",
  "image/jpeg": bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9,
  "image/webp": bytes => /^RIFF[\s\S]{4}WEBPVP8[ LX]$/.test(String.fromCharCode(...bytes.subarray(0, 16))),
  "image/gif": bytes => /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6))) && bytes.at(-1) === 0x3b,
};

export async function saveImages(bucket: R2Bucket, id: string, startedAt: number, reading: Reading, urls: string[]) {
  const sources: string[] = [];
  const deadline = AbortSignal.timeout(10_000);
  const pending = urls.entries();
  let remaining = 6_000_000;
  async function download() {
    for (const [index, url] of pending) {
      if (deadline.aborted || !remaining) break;
      try {
        const { bytes, type } = await fetchRemote(url, Object.keys(signatures), Math.min(1_500_000, remaining), deadline);
        if (bytes.length < 20 || bytes.length > remaining || !signatures[type](bytes)) continue;
        remaining -= bytes.length;
        const key = `${id}/${startedAt}/${index}`;
        await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
        sources[index] = "/api/media/" + key;
      } catch {
        continue;
      }
    }
  }
  await Promise.all([download(), download()]);
  reading.images = sources.filter(Boolean);
  reading.html = reading.html.replace(/<span data-image="(\d+)">([^<]*)<\/span>/g, (_, index, alt) =>
    sources[index] ? `<img src="${sources[index]}" alt="${alt}">` : alt
  );
}

export async function cleanupImages({ DB: db, MEDIA }: Env) {
  try {
    const { results } = await db.prepare(`
      SELECT revision, id, startedAt FROM imageCleanup WHERE deleteAfter <= ? ORDER BY revision LIMIT 8
    `).bind(Date.now()).all<{ revision: number, id: string, startedAt: number }>();
    if (!results.length) return;
    await MEDIA.delete(results.flatMap(({ id, startedAt }) =>
      Array.from({ length: maxImages }, (_, index) => `${id}/${startedAt}/${index}`)));
    // A late upload can requeue the same attempt while R2 is deleting it.
    await db.batch(results.map(({ revision }) =>
      db.prepare("DELETE FROM imageCleanup WHERE revision = ?").bind(revision)));
  } catch {
    // The next library sync can repeat both the R2 delete and D1 acknowledgement.
  }
}

export async function readImage(env: Env, key: string) {
  const [id, startedAt] = key.split("/");
  const ready = await env.DB.prepare("SELECT id FROM articles WHERE id = ? AND startedAt = ? AND status = 'ready'")
    .bind(id, startedAt).first();
  if (!ready) return null;
  const image = await env.MEDIA.get(key);
  if (!image) return null;
  return new Response(image.body, { headers: {
    "Content-Type": image.httpMetadata!.contentType!,
  } });
}
