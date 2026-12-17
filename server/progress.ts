import { remainingMinutes } from "./reading-time";
import type { Progress } from "../shared";

export async function saveProgress(db: D1Database, id: string, body: Record<string, unknown>) {
  const { base, paragraph } = body;
  if (![base, paragraph].every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) return "invalid";
  const html = paragraph ? await db.prepare(`
    SELECT json_extract(reader, '$.html') AS html FROM articles WHERE id = ? AND status = 'ready'
  `).bind(id).first<string>("html") : null;
  const remaining = html ? remainingMinutes(html, Number(paragraph)) : null;
  const [, result] = await db.batch<Progress>([
    db.prepare(`
      UPDATE articles SET paragraph = ?1, remainingMinutes = ?4, progressVersion = progressVersion + 1,
        rewindBase = CASE WHEN ?1 < paragraph THEN ?2 ELSE rewindBase END,
        rewindFrom = CASE WHEN ?1 < paragraph THEN paragraph ELSE rewindFrom END
      WHERE id = ?3 AND status = 'ready' AND paragraph != ?1
        AND (progressVersion = ?2 OR (
          ?2 BETWEEN rewindBase AND progressVersion AND paragraph < ?1
          AND NOT (rewindBase = ?2 AND rewindFrom = ?1)
        ))
    `).bind(paragraph, base, id, remaining),
    db.prepare(`
      SELECT paragraph, progressVersion AS version FROM articles WHERE id = ? AND status = 'ready'
    `).bind(id),
  ]);
  return result.results[0];
}
