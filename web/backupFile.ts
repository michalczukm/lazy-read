import { unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { maxImageBytes, maxImages, maxTotalBytes, validImage } from '../content/images'
import { normalizedUrl } from '../server/url'
import { sanitizeCopy } from '../content/markup'
import { articleSchema, readingSchema } from '../content/portable'
import { hasArticleText, maxReadingBytes, portableBytes } from '../content/text'
import type { Snapshot } from './offline'

const maxArchiveBytes = 256 * 1024 * 1024
const maxArticles = 10_000

function limit(size: number, max: number) {
  if (size > max) throw new Error('Backup size limit exceeded')
}

function archiveBudget() {
  const names = new Set<string>()
  let total = 0
  return (name: string, size: number) => {
    if (names.has(name) || !/^(?:manifest\.json|\d{1,5}(?:\.json|\/\d))$/.test(name)) {
      throw new Error('Invalid filename')
    }
    names.add(name)
    total += size
    limit(total, maxArchiveBytes)
    limit(names.size, 20_000)
    if (name === 'manifest.json') limit(size, 8 * 1024 * 1024)
    else limit(size, name.endsWith('.json') ? maxReadingBytes + 512 : maxImageBytes)
  }
}

const manifest = z.strictObject({ version: z.literal(1), articles: z.array(articleSchema).max(maxArticles) }).refine(({ articles }) => {
  const ids = new Set(articles.map(a => a.id))
  const urls = articles.filter(a => a.url).map(a => normalizedUrl(new URL(a.url)))
  const priorities = articles.flatMap(a => a.upNext === null ? [] : [a.upNext]).sort((a, b) => a - b)
  return ids.size === articles.length && new Set(urls).size === urls.length &&
    priorities.every((value, index) => value === index)
})
const record = z.strictObject({
  reading: readingSchema, types: z.array(z.string().max(32)).max(maxImages),
}).refine(({ reading, types }) => types.length === reading.images.length)
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

function decode(bytes: Uint8Array) {
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  // Zod builds an issue per invalid item even after an array exceeds its limit.
  if (Array.isArray(value?.articles)) limit(value.articles.length, maxArticles)
  if (Array.isArray(value?.reading?.images)) limit(value.reading.images.length, maxImages)
  if (Array.isArray(value?.types)) limit(value.types.length, maxImages)
  return value
}

async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

function checkedRecord(value: unknown, base: string) {
  const { reading, types } = record.parse(value)
  reading.html = sanitizeCopy(reading.html, reading.images, base)
  limit(portableBytes(reading), maxReadingBytes)
  if (!hasArticleText(reading.html)) throw new Error('Missing article text')
  for (const path of reading.images) {
    if (!reading.html.includes(`<img src="${path}"`)) throw new Error('Unreferenced image')
  }
  return { reading, types }
}

export async function exportBackup({ articles, copies }: Snapshot) {
  const reserve = archiveBudget()
  const files: Record<string, Uint8Array> = {}
  function addJson(name: string, value: unknown) {
    const bytes = encode(value)
    reserve(name, bytes.length)
    files[name] = bytes
  }

  addJson('manifest.json', manifest.parse({ version: 1, articles }))
  for (const [index, article] of articles.entries()) {
    if (article.status !== 'ready') continue
    const { reading: stored, images } = copies[article.id]
    const { progress, ...reading } = stored as typeof stored & { progress?: unknown }
    const types = reading.images.map(path => images[path].type)
    addJson(index + '.json', checkedRecord({ reading, types }, article.url))
    let total = 0
    for (const [i, path] of reading.images.entries()) {
      const image = images[path]
      const name = index + '/' + i
      total += image.size
      limit(total, maxTotalBytes)
      reserve(name, image.size)
      files[name] = new Uint8Array(await image.arrayBuffer())
      if (!validImage(image.type, files[name])) throw new Error('Invalid image')
    }
  }
  const bytes = zipSync(files, { level: 0 })
  limit(bytes.length + 64, maxArchiveBytes)
  // ZIP ends with a two-byte comment length. fflate doesn't verify CRCs on read.
  bytes[bytes.length - 2] = 64
  return new Blob([bytes, await checksum(bytes)], { type: 'application/zip' })
}

export async function readBackup(file: Blob): Promise<Snapshot> {
  limit(file.size, maxArchiveBytes)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (new TextDecoder().decode(bytes.subarray(-64)) !== await checksum(bytes.subarray(0, -64))) {
    throw new Error('Damaged backup')
  }
  const reserve = archiveBudget()
  const files = unzipSync(bytes, {
    filter({ name, size, originalSize, compression }) {
      if (compression !== 0 || size !== originalSize) throw new Error('Expected uncompressed files')
      reserve(name, size)
      return true
    },
  })
  function take(name: string) {
    const data = files[name]
    if (!data) throw new Error('Missing file')
    delete files[name]
    return data
  }
  const { articles } = manifest.parse(decode(take('manifest.json')))
  const copies: Snapshot['copies'] = {}
  for (const [index, article] of articles.entries()) {
    if (article.status === 'preparing') article.status = 'failed'
    if (article.status !== 'ready') continue
    const { reading, types } = checkedRecord(decode(take(index + '.json')), article.url)
    const images: Record<string, Blob> = {}
    let remaining = maxTotalBytes
    for (const [i, path] of reading.images.entries()) {
      const data = take(index + '/' + i)
      if (!validImage(types[i], data) || data.length > remaining) throw new Error('Invalid image')
      remaining -= data.length
      images[path] = new Blob([data], { type: types[i] })
    }
    copies[article.id] = { reading, images }
  }
  if (Object.keys(files).length) throw new Error('Unexpected files')
  return { articles, copies }
}
