import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hash } from 'node:crypto'
import { build } from 'esbuild'
import { unzipSync, zipSync } from 'fflate'
import { diagram, html, page, publisher } from './publisher.mjs'
import { setup } from './harness.mjs'
import { jsonPost, login } from './client.mjs'

const { outputFiles } = await build({
  entryPoints: ['web/backupFile.ts'], bundle: true, write: false, format: 'esm', platform: 'browser',
})
const { exportBackup, readBackup } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const path = '/local-media/0'
function library() {
  const article = {
    id: crypto.randomUUID(), title: 'Żagle', url: 'https://gone.test/boats', archived: true,
    progress: { paragraph: 2, version: 3 }, createdAt: 1_701_020_345_678, status: 'ready', minutes: 1, upNext: null,
  }
  const reading = {
    html: '<p>Boats</p><p>On the lake</p><figure><img src="/local-media/0" alt="At sea"><figcaption>Wind</figcaption></figure>',
    byline: 'Sam', language: 'pl', frameBlocked: false, images: [path],
  }
  const note = { ...article, id: crypto.randomUUID(), title: 'My notes', url: '', archived: false, upNext: 0 }
  return {
    articles: [note, article],
    copies: {
      [article.id]: { reading, images: { [path]: new Blob([diagram], { type: 'image/png' }) } },
      [note.id]: { reading: { ...reading, html: '<p>My notes</p>', images: [] }, images: {} },
    },
  }
}

test('a portable ZIP preserves the Inbox, Up next, Archive, paragraphs and illustrations without session data', async () => {
  const snapshot = library()
  const [note, web] = snapshot.articles
  snapshot.copies[web.id].missingImages = true
  const articles = [note, { ...web, captureId: 'private', linkOnly: true }]
  const file = await exportBackup({ ...snapshot, articles, session: 'private', outbox: [{ opId: 'private' }] })
  assert.equal(file.type, 'application/zip')
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  assert.equal(JSON.parse(new TextDecoder().decode(entries['manifest.json'])).version, 1)
  assert.ok(Object.values(entries).every(bytes => !Buffer.from(bytes).includes('private')))
  const restored = await readBackup(file)
  assert.deepEqual(restored.articles, snapshot.articles)
  assert.equal(restored.copies[web.id].missingImages, true)
  for (const { id } of restored.articles) assert.deepEqual(restored.copies[id].reading, snapshot.copies[id].reading)
  const blob = restored.copies[snapshot.articles[1].id].images[path]
  assert.equal(blob.type, 'image/png')
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), diagram)
})

test('extracted articles with long metadata survive backup and Cloud transfer', async t => {
  const long = 'x'.repeat(17_000)
  const source = page(long, '<p>A short article with a very long title and byline.</p>')
    .replace('Jo Smith', long).replace('lang="en"', `lang="${long}"`)
  const app = await setup(t, publisher(() => html(source)))
  const article = library().articles[1]
  const response = await app.request('/api/assist', jsonPost({ url: article.url }))
  assert.equal(response.status, 200)
  const { title, minutes, reading } = JSON.parse((await response.formData()).get('article'))
  const backup = await exportBackup({
    articles: [{ ...article, title, minutes }], copies: { [article.id]: { reading, images: {} } },
  })
  const { articles, copies } = await readBackup(backup)
  const owner = await login(app)
  assert.deepEqual(copies[article.id].reading, reading)
  const body = { opId: crypto.randomUUID(), article: articles[0], reading: null, images: {} }
  assert.equal((await owner.post('/api/import', body)).status, 200)
  assert.equal((await owner.library()).articles[0].title, long.slice(0, 16_384))
  assert.equal(reading.byline.length, 16_384)
  assert.equal(reading.language.length, 256)
})

test('corruption in either the ZIP envelope or a readable article invalidates the whole backup', async () => {
  const file = await exportBackup(library())
  const data = Buffer.from(await file.arrayBuffer())
  for (const index of [0, data.indexOf('Boats'), data.indexOf(diagram) + 60]) {
    const damaged = Buffer.from(data)
    damaged[index] ^= 1
    await assert.rejects(readBackup(new Blob([damaged])))
  }
})

async function forged(change, level = 0) {
  const file = await exportBackup(library())
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const json = name => JSON.parse(new TextDecoder().decode(files[name]))
  const manifest = json('manifest.json')
  const record = json('1.json')
  change(manifest, record, files)
  files['manifest.json'] = Buffer.from(JSON.stringify(manifest))
  files['1.json'] = Buffer.from(JSON.stringify(record))
  const archive = zipSync(files, { level })
  archive[archive.length - 2] = 64
  return new Blob([archive, hash('sha256', archive, 'hex')])
}

test('even a correctly checksummed backup can only restore safe Reader markup and known images', async () => {
  const file = await forged((_, { reading }) => {
    reading.html += '<p onclick="attack()"><script>bad()</script><a href="javascript:run()">Link</a>' +
      '<img src="https://tracking.test/track" onerror="attack()" alt="Blocked"></p>'
  })
  const { articles, copies } = await readBackup(file)
  const { reading } = copies[articles[1].id]
  assert.equal(reading.html, '<p>Boats</p><p>On the lake</p><figure><img src="/local-media/0" alt="At sea"><figcaption>Wind</figcaption></figure><p>LinkBlocked</p>')
})

test('rejects invalid articles, priorities, mismatched images and unexpected files before restore', async () => {
  for (const change of [
    archive => { archive.version++ },
    ({ articles }) => { articles[1].id = articles[0].id },
    ({ articles }) => { articles[0].url = 'https://gone.test/boats?utm_source=email' },
    ({ articles }) => { articles[0].upNext = 8 },
    ({ articles }) => { articles[0].progress.paragraph = -1 },
    ({ articles }) => { articles[0].url = 'javascript:attack()' },
    (_, { reading }) => { reading.html = '<script>attack()</script>' },
    (_, { reading }) => { reading.images[0] = '/api/media/../../admin' },
    (_, { reading }) => { reading.images[0] = '/local-media/2' },
    (_, record) => { record.types = [] },
    (_, record) => { record.types[0] = 'image/svg+xml' },
    (_, record, files) => { files['1/0'] = Buffer.from('<svg onload="attack()"></svg>') },
    (_, record, files) => { files['1/0'] = Buffer.concat([diagram.subarray(0, 16), Buffer.alloc(40), diagram.subarray(-8)]) },
    (_, record, files) => { delete files['1/0'] },
    (_, record, files) => { files['../unsafe'] = diagram },
    (_, record, files) => { files['9.json'] = files['0.json'] },
  ]) await assert.rejects(readBackup(await forged(change)), String(change))
})

test('limits ZIP expansion, file count and byte sizes before interpreting entries', async () => {
  await assert.rejects(readBackup(await forged(() => {}, 9)))
  const tooMany = await forged((_, record, files) => {
    for (let i = 0; i < 20_001; i++) files[i + '.json'] = Buffer.alloc(0)
  })
  await assert.rejects(readBackup(tooMany), /limit/)
  const oversized = await forged((_, record, files) => { files['1/0'] = new Uint8Array(1_500_001) })
  await assert.rejects(readBackup(oversized), /limit/)
  const tooManyArticles = await forged(manifest => { manifest.articles = Array(10_001).fill(null) })
  await assert.rejects(readBackup(tooManyArticles), /limit/)
  const doubleEncoded = await forged((_, { reading }) => { reading.html += '&'.repeat(300_000) })
  await assert.rejects(readBackup(doubleEncoded), /limit/)
})

test('restored copy sizes account for plain quotes and private image paths', async () => {
  const quotes = '"'.repeat(260_000)
  const file = await forged((_, { reading }) => { reading.html += `<p>${quotes}</p>` })
  const { articles, copies } = await readBackup(file)
  assert.ok(copies[articles[1].id].reading.html.endsWith(`<p>${quotes}</p>`))

  const tooLarge = await forged((_, { reading }) => {
    reading.html += 'x'.repeat(1_500_000 - Buffer.byteLength(JSON.stringify(reading)) - 50)
  })
  await assert.rejects(readBackup(tooLarge), /limit/)
})

test('export accepts previously downloaded copies while using the latest device progress', async () => {
  const snapshot = library()
  const { id } = snapshot.articles[1]
  snapshot.copies[id].reading.progress = { paragraph: 0, version: 1 }
  const restored = await readBackup(await exportBackup(snapshot))
  assert.equal(restored.articles[1].progress.paragraph, 2)
  assert.ok(!('progress' in restored.copies[id].reading))
  const stale = await forged((_, { reading }) => { reading.progress = { paragraph: 0, version: 1 } })
  await assert.rejects(readBackup(stale))
})

test('export refuses to create an incomplete or unusable backup', async () => {
  for (const change of [
    copy => { delete copy.images[path] },
    copy => { copy.images[path] = new Blob(['not a PNG'], { type: 'image/png' }) },
    copy => { copy.reading.html = '<p>Illustration missing</p>' },
    copy => { copy.reading.html += '&'.repeat(300_000) },
  ]) {
    const snapshot = library()
    change(snapshot.copies[snapshot.articles[1].id])
    await assert.rejects(exportBackup(snapshot), String(change))
  }
  const snapshot = library()
  delete snapshot.copies[snapshot.articles[0].id]
  await assert.rejects(exportBackup(snapshot))
})

test('restored links without text require a deliberate retry before contacting anyone', async () => {
  const snapshot = library()
  const article = snapshot.articles[1]
  delete snapshot.copies[article.id]
  article.status = 'preparing'
  article.minutes = null
  const restored = await readBackup(await exportBackup(snapshot))
  assert.deepEqual(restored.articles[1], { ...article, status: 'failed' })
})
