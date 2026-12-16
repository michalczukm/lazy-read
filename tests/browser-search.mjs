import assert from 'node:assert/strict'
import { browser, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
const search = query => browser('find', 'role', 'searchbox', 'fill', query)
const titles = () => evaluate("Array.from(document.querySelectorAll('main li strong'), el => el.innerText)")
const fixtures = new Map([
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
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn(app.password)
  assert.deepEqual(await titles(), ['Hiking in winter', 'A weekend in Łódź'])
  assert.match(await browser('snapshot', '-i'), /button "Search"/)
  await click('Search')
  await search('LODZ')
  assert.deepEqual(await titles(), ['A weekend in Łódź'])
  console.log('Title search browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
