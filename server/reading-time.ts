import { parseHTML } from "linkedom";
import { z } from "zod";
import { maxReadingBytes, minutesFrom, readingBlocks, readingMinutes } from "../content/text";

export const duration = z.int().positive().max(readingMinutes(maxReadingBytes));

export function remainingMinutes(html: string, paragraph: number) {
  if (!paragraph) return null;
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  return minutesFrom(document.body, document.body.querySelectorAll(readingBlocks)[paragraph - 1]);
}
