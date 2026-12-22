import { maxImages } from "../content/images";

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
  const ready = await env.DB.prepare("SELECT id FROM articles WHERE id = ? AND startedAt = ? AND status = 'ready' AND reader IS NOT NULL")
    .bind(id, startedAt).first();
  if (!ready) return null;
  const image = await env.MEDIA.get(key);
  if (!image) return null;
  return new Response(image.body, { headers: {
    "Content-Type": image.httpMetadata!.contentType!,
  } });
}
