import { z } from "zod";
import { duration, remainingMinutes } from "./reading-time";
import type { Progress } from "../shared";

const position = z.strictObject({
  base: z.int().nonnegative(), paragraph: z.int().nonnegative(), remainingMinutes: duration.nullish(),
});

export async function saveProgress(db: D1Database, id: string, body: Record<string, unknown>) {
  const parsed = position.safeParse(body);
  if (!parsed.success) return "invalid";
  const { base, paragraph, remainingMinutes: estimate } = parsed.data;
  const html = paragraph ? await db.prepare(`
    SELECT json_extract(reader, '$.html') AS html FROM articles WHERE id = ? AND status = 'ready'
  `).bind(id).first<string>("html") : null;
  const remaining = html ? remainingMinutes(html, paragraph) : paragraph ? estimate ?? null : null;
  const [, result] = await db.batch<Progress>([
    db.prepare(`
      UPDATE articles SET paragraph = ?1, progressVersion = progressVersion + 1,
        remainingMinutes = CASE WHEN reader IS NULL AND minutes IS NOT NULL THEN min(minutes, ?4) ELSE ?4 END,
        rewindBase = CASE WHEN ?1 < paragraph THEN ?2 ELSE rewindBase END,
        rewindFrom = CASE WHEN ?1 < paragraph THEN paragraph ELSE rewindFrom END
      WHERE id = ?3 AND paragraph != ?1
        AND (progressVersion = ?2 OR (
          ?2 BETWEEN rewindBase AND progressVersion AND paragraph < ?1
          AND NOT (rewindBase = ?2 AND rewindFrom = ?1)
        ))
    `).bind(paragraph, base, id, remaining),
    db.prepare(`
      SELECT paragraph, progressVersion AS version FROM articles WHERE id = ?
    `).bind(id),
  ]);
  return result.results[0];
}
