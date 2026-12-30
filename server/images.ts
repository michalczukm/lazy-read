import { maxImages } from "../content/images";
import type { LibraryEnv } from "./session";

export async function cleanupImages({ DB: db, MEDIA, readerId }: LibraryEnv) {
  try {
    const { results } = await db.prepare(`
      SELECT revision, id, startedAt FROM imageCleanup WHERE readerId = ? AND deleteAfter <= ? ORDER BY revision LIMIT 8
    `).bind(readerId, Date.now()).all<{ revision: number, id: string, startedAt: number }>();
    if (!results.length) return;
    await MEDIA.delete(results.flatMap(({ id, startedAt }) =>
      Array.from({ length: maxImages }, (_, index) => `${readerId}/${id}/${startedAt}/${index}`)));
    // A late upload can requeue the same attempt while R2 is deleting it.
    await db.batch(results.map(({ revision }) =>
      db.prepare("DELETE FROM imageCleanup WHERE readerId = ? AND revision = ?").bind(readerId, revision)));
  } catch {
    // The next library sync can repeat both the R2 delete and D1 acknowledgement.
  }
}

export async function readImage({ DB: db, MEDIA, readerId }: LibraryEnv, key: string) {
  const [id, startedAt] = key.split("/");
  const ready = await db.prepare(`
    SELECT id FROM articles WHERE readerId = ? AND id = ? AND startedAt = ? AND status = 'ready' AND reader IS NOT NULL
  `).bind(readerId, id, startedAt).first();
  if (!ready) return null;
  const image = await MEDIA.get(`${readerId}/${key}`);
  if (!image) return null;
  return new Response(image.body, { headers: {
    "Content-Type": image.httpMetadata!.contentType!,
  } });
}
