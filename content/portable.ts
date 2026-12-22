import { z } from "zod";
import { publicUrl } from "../server/url";
import { imagePathPattern, maxImages } from "./images";
import { maxLanguageLength, maxMetadataLength, maxReadingBytes } from "./text";

const nonnegative = z.int().nonnegative();

export const articleSchema = z.strictObject({
  id: z.uuid().lowercase(),
  url: z.string().refine(value => !value || !!publicUrl(value)),
  title: z.string().max(maxMetadataLength),
  createdAt: nonnegative.max(8_640_000_000_000_000),
  archived: z.boolean(),
  upNext: nonnegative.nullable(),
  progress: z.strictObject({ paragraph: nonnegative, version: nonnegative }),
  status: z.enum(["preparing", "ready", "failed"]),
  minutes: z.int().positive().nullable(),
  contentVersion: nonnegative.optional(),
  linkOnly: z.boolean().optional(),
  remainingMinutes: nonnegative.nullish(),
}).refine(article =>
  (article.status === "ready") === (article.minutes !== null) &&
  (article.status === "ready" || article.url !== "") &&
  (!article.archived || article.upNext === null)
);

export const imagePathSchema = z.string().max(128).regex(imagePathPattern);

export const readingSchema = z.strictObject({
  html: z.string().min(1).max(maxReadingBytes),
  images: z.array(imagePathSchema).max(maxImages).refine(images => new Set(images).size === images.length),
  language: z.string().max(maxLanguageLength),
  byline: z.string().max(maxMetadataLength),
  frameBlocked: z.boolean(),
});
