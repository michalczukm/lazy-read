import { z } from "zod";
import { publicUrl } from "../server/url";
import { maxImages } from "./images";

const nonnegative = z.int().nonnegative();

export const articleSchema = z.strictObject({
  id: z.uuid().lowercase(),
  url: z.string().refine(value => !value || !!publicUrl(value)),
  title: z.string().max(16_384),
  createdAt: nonnegative.max(8_640_000_000_000_000),
  archived: z.boolean(),
  upNext: nonnegative.nullable(),
  progress: z.strictObject({ paragraph: nonnegative, version: nonnegative }),
  status: z.enum(["preparing", "ready", "failed"]),
  minutes: z.int().positive().nullable(),
  contentVersion: nonnegative.optional(),
  remainingMinutes: nonnegative.nullish(),
}).refine(article =>
  (article.status === "ready") === (article.minutes !== null) &&
  (article.status === "ready" || article.url !== "") &&
  (!article.archived || article.upNext === null)
);

export const imagePathSchema = z.string().max(128).regex(/^\/(?:local-media|api\/media\/[a-f0-9-]+\/\d+)\/\d+$/);

export const readingSchema = z.strictObject({
  html: z.string().min(1).max(1_500_000),
  images: z.array(imagePathSchema).max(maxImages).refine(images => new Set(images).size === images.length),
  language: z.string().max(256),
  byline: z.string().max(16_384),
  frameBlocked: z.boolean(),
});
