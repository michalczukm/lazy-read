import assert from 'node:assert/strict'
import { browser, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, illustration, page, prepared, publisher } from './publisher.mjs'

const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
const online = state => browser('set', 'offline', state ? 'off' : 'on')
const app = await serve(publisher(url => {
  if (url.pathname === '/city') return html(page('A weekend in Łódź',
    '<p>The last tram carried us back to the city centre just before midnight.</p>'))
  return illustration(url)
}))

try {
  const owner = await login(app)
  async function add(path) {
    const url = 'https://publisher.test' + path
    await owner.post('/api/articles', { url })
    const article = await prepared(owner, url)
    assert.equal(article.status, 'ready')
    return article.id
  }
  const city = await add('/city')
  await owner.post('/api/organize', { action: 'archive', id: city })
  await add('/reading')

  await browser('open', app.url)
  await signIn(app.password)
  await see('Seasons in the valley')
  await see('Available offline')
  await online(false)
  await browser('reload')
  await see('Seasons in the valley')
  assert.ok(await evaluate('document.querySelector("input[type=url]").disabled'))
  assert.ok(await evaluate('document.querySelector("button[aria-label^=Actions]").disabled'))
  await click('Search')
  await browser('find', 'role', 'searchbox', 'fill', 'weeknd in Lodz')
  await see('A weekend in Łódź')
  await see('Online only')
  assert.ok(await evaluate('document.querySelector("button[aria-label*=weekend]").disabled'))
  await click('Done')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.match(await browser('get', 'text', 'article'), /Early summer.*Snow returns.*By December/s)
  await click('Back')
  console.log('Offline browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
