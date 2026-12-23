import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { jsonPost, login } from './client.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const url = 'https://publisher.test/long'
const paragraphs = Array.from({ length: 100 }, (_, i) =>
  `<p>Chapter ${i + 1} of the long journey home by train, from mountain peaks to the coast.</p>`).join('')

async function reading(t) {
  const app = await setup(t, publisher(() => html(page('The train', paragraphs))))
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const path = '/api/articles/' + article.id
  return { app, owner, article, path, progress: path + '/progress' }
}

test('time remaining includes definitions beyond the last paragraph and excludes earlier chapters', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const { id } = await app.seedLegacy(url, 'Guide',
    '<p>' + 'Past '.repeat(440) + '</p><p>Chapter</p><dl><dt>Topic</dt><dd>' + 'Word '.repeat(2200) + '</dd></dl>')
  const update = await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 2 })
  assert.equal(update.status, 200)
  assert.equal((await owner.library()).articles[0].remainingMinutes, 11)
})

test('a position inside a quotation counts only its remaining text and the following blocks', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const quote = '<blockquote><p>' + 'Past '.repeat(440) + '</p><p>' + 'Here '.repeat(120) + '</p></blockquote>'
  const { id } = await app.seedLegacy(url, 'Guide', quote + '<p>' + 'Next '.repeat(120) + '</p>')
  await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 3 })
  assert.equal((await owner.library()).articles[0].remainingMinutes, 2)
})

test('a second device resumes at the saved paragraph even after a repeated save', async t => {
  const { app, owner, article, path, progress } = await reading(t)
  const phone = await login(app)
  assert.deepEqual(article.progress, { version: 0, paragraph: 0 })
  const update = await owner.post(progress, { base: 0, paragraph: 40 })
  assert.equal(update.status, 200)
  const saved = { version: 1, paragraph: 40 }
  assert.deepEqual(await update.json(), saved)
  await phone.post('/api/articles', { url })
  assert.deepEqual((await phone.library()).articles[0].progress, saved)
  assert.equal((await phone.get(path)).status, 404)
})

for (const [first, second] of [[40, 70], [70, 40]]) {
  test(`concurrent saves at ${first}% then ${second}% keep the farther place and allow a deliberate rewind`, async t => {
    const { app, owner, progress } = await reading(t)
    const phone = await login(app)
    const save = async (device, paragraph, base = 0) => {
      const result = await device.post(progress, { base, paragraph })
      assert.equal(result.status, 200)
      return result.json()
    }
    const initial = await save(owner, first)
    assert.deepEqual(await save(owner, first), initial)
    const farther = await save(phone, second)
    assert.equal(farther.paragraph, 70)
    assert.deepEqual((await owner.library()).articles[0].progress, farther)
    assert.deepEqual(await save(phone, 70, farther.version), farther)
    const earlier = await save(owner, 15, farther.version)
    assert.equal(earlier.paragraph, 15)
    assert.deepEqual(await save(phone, 70), earlier)
    assert.deepEqual((await phone.library()).articles[0].progress, earlier)
  })
}

test('invalid, unauthenticated and post-deletion updates cannot alter the library', async t => {
  const { app, owner, article, progress } = await reading(t)
  const update = { base: 0, paragraph: 5 }
  assert.equal((await app.request(progress, jsonPost(update))).status, 401)
  for (const body of [
    {}, { ...update, base: -1 }, { ...update, paragraph: 2.5 }, { ...update, paragraph: '9' },
    ...[-1, 0, 1.5, '2', 1e9].map(remainingMinutes => ({ ...update, remainingMinutes })),
  ]) {
    assert.equal((await owner.post(progress, body)).status, 400)
  }
  assert.deepEqual((await owner.library()).articles, [article])
  await owner.post('/api/organize', { action: 'delete', id: article.id, archived: false, confirmed: true })
  assert.equal((await owner.post(progress, update)).status, 404)
  assert.deepEqual((await owner.library()).articles, [])
})

test('an offline advance survives intervening autosaves until an intentional rewind', async t => {
  const { owner, progress } = await reading(t)
  const save = async (base, paragraph) => (await owner.post(progress, { base, paragraph })).json()
  await save(0, 10)
  await save(1, 40)
  const farther = await save(0, 70)
  assert.equal(farther.paragraph, 70)
  assert.deepEqual(await save(99, 90), farther)
  const rewind = await save(farther.version, 20)
  assert.equal(rewind.paragraph, 20)
  assert.deepEqual(await save(0, 70), rewind)
  assert.deepEqual(await save(1, 40), rewind)
})

test('replaying an unchanged paragraph cannot undo a later rewind from that position', async t => {
  const { owner, progress } = await reading(t)
  const save = async (base, paragraph) => (await owner.post(progress, { base, paragraph })).json()
  const current = await save(0, 70)
  assert.deepEqual(await save(1, 70), current)
  const rewind = await save(1, 15)
  assert.equal(rewind.paragraph, 15)
  assert.deepEqual(await save(1, 70), rewind)
  assert.equal((await save(1, 40)).paragraph, 40)
  assert.equal((await save(1, 70)).paragraph, 40)
})
