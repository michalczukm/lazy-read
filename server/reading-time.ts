import { parseHTML } from "linkedom";
import { z } from "zod";
import { maxReadingBytes, readingMinutes } from "../content/text";

export const duration = z.int().positive().max(readingMinutes(maxReadingBytes));

export function remainingMinutes(html: string, paragraph: number) {
  if (!paragraph) return null;
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const blocks = document.body.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,pre,figure,table,blockquote");
  let start = blocks[paragraph - 1];
  if (!start) return null;
  while (start !== document.body) {
    while (start.previousSibling) start.previousSibling.remove();
    start = start.parentElement!;
  }
  return readingMinutes(document.body.innerText.trim().split(/\s+/).length);
}
