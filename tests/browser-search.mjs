import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

async function search(query) {
  await browser('find', 'role', 'searchbox', 'click')
  await browser('press', process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await browser('keyboard', 'inserttext', query)
  assert.equal(await evaluate('document.querySelector("input[type=search]").value'), query)
}

const titles = () => evaluate("Array.from(document.querySelectorAll('main li strong'), el => el.innerText)")
const fixtures = new Map([
  ['/exact', 'Reading'],
  ['/near', 'Reeding'],
  ['/city', 'A weekend in Łódź'],
  ['/mountains', 'Hiking in winter'],
])
const app = await serve(publisher(url => html(page(fixtures.get(url.pathname),
  '<p>Snowfall brought the trains to a standstill, so the visitors stayed another day.</p>',
))))
try {
  const owner = await login(app)
  for (const [path, title] of fixtures) {
    const url = 'https://publisher.test' + path
    await owner.post('/api/articles', { url })
    const article = await prepared(owner, url)
    assert.equal(article.title, title)
    if (path === '/exact') await owner.post('/api/organize', { action: 'archive', id: article.id })
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn(app.password)
  const inbox = ['Hiking in winter', 'A weekend in Łódź', 'Reeding']
  await browser('wait', '--fn', `Array.from(document.querySelectorAll("main li"))
    .filter(row => row.innerText.includes("Available offline")).length === ${inbox.length}`)
  assert.deepEqual(await titles(), inbox)
  await click('Archive')
  await browser('wait', '--fn', 'document.querySelector("main li")?.innerText.includes("Available offline")')
  await click('Inbox')
  await evaluate("navigator.locks.request('lazy-read-sync', () => performance.clearResourceTimings())")
  await click('Search')
  await search('LODZ')
  assert.deepEqual(await titles(), ['A weekend in Łódź'])
  await search('reading')
  assert.deepEqual(await titles(), ['Reading', 'Reeding'])
  const rows = await evaluate("Array.from(document.querySelectorAll('main li'), el => el.innerText)")
  assert.match(rows[0], /Archive/)
  assert.match(rows[1], /Inbox/)
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await click('Actions for Reeding')
  await browser('wait', 'dialog[open]')
  const actions = await evaluate("Array.from(document.querySelectorAll('dialog button:enabled'), el => el.innerText)")
  assert.doesNotMatch(actions.join(), /Move/)
  assert.equal(actions[0], 'Add to Up next')
  assert.ok(!actions.includes('Download images'))
  await browser('press', 'Escape')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await search('readng')
  assert.deepEqual(await titles(), ['Reading'])
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => !r.name.includes("/api/"))'))
  await click('Reading')
  await browser('wait', 'article p')
  await click('Back')
  assert.deepEqual(await titles(), ['Reading'])
  assert.equal(await browser('get', 'value', 'input[type=search]'), 'readng')
  await search('   ')
  assert.deepEqual(await titles(), inbox)
  for (const term of ['smith', 'publisher', 'mountains', 'snowfall']) {
    await search(term)
    assert.deepEqual(await titles(), [], term)
  }
  assert.match(await browser('get', 'text', 'main'), /No matching titles/)
  await click('Clear search')
  assert.deepEqual(await titles(), inbox)
  await click('Done')
  assert.deepEqual(await titles(), inbox)
  console.log('Title search browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
