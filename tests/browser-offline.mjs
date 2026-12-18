import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, illustrated, illustration, page, prepared, publisher } from './publisher.mjs'

const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
async function online(state) {
  const reported = await evaluate('navigator.onLine')
  await browser('set', 'offline', state ? 'off' : 'on')
  // Chrome's network emulation can reset navigator.onLine on reload.
  if (state && reported) await evaluate("window.dispatchEvent(new Event('online'))")
}
const app = await serve(publisher(url => {
  if (url.pathname === '/city') return html(page('A weekend in Łódź',
    Array.from({ length: 60 }, (_, i) =>
      `<p>Stop ${i + 1}. The last tram carried us back to the city centre just before midnight.</p>`).join('')))
  if (url.pathname === '/second') return html(illustrated.replaceAll('Seasons in the valley', 'The second valley'))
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
  const valley = await add('/reading')

  await browser('open', app.url)
  await browser('set', 'viewport', '375', '650')
  await signIn(app.password)
  await see('Seasons in the valley')
  await see('Available offline')
  await click('Archive')
  await see('A weekend in Łódź')
  await see('Available offline')
  await click('Inbox')
  await online(false)
  await browser('reload')
  await see('Seasons in the valley')
  assert.ok(await evaluate('!document.querySelector("input[type=url]").disabled'))
  await click('Actions for Seasons in the valley')
  await click('Archive article')
  await see('Your inbox is empty')
  await click('Archive')
  await see('Seasons in the valley')
  await browser('wait', '--fn', '(document.body.innerText.match(/Available offline/g) ?? []).length === 2')
  await click('Inbox')
  await click('Search')
  await browser('find', 'role', 'searchbox', 'fill', 'weeknd in Lodz')
  await see('A weekend in Łódź')
  await see('Available offline')
  assert.ok(await evaluate('!document.querySelector("button[aria-label*=weekend]").disabled'))
  await browser('focus', 'button[aria-label="A weekend in Łódź"]')
  await browser('press', 'Enter')
  await see('Stop 60.')
  await click('Back')
  await click('Done')
  await click('Archive')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.match(await browser('get', 'text', 'article'), /Early summer.*Snow returns.*By December/s)
  await click('Original')
  await see('Original needs an internet connection.')
  await click('Reader')
  await click('Back')

  await click('Inbox')
  await owner.post('/api/organize', { action: 'restore', id: city })
  const second = await add('/second')
  await browser('network', 'route', '**/api/articles/' + second, '--abort')
  await online(true)
  await see('The second valley')
  assert.equal((await owner.library()).articles.find(a => a.id === valley).archived, true)
  await see('Refresh')
  assert.match(await browser('get', 'text', 'main'), /Online only.*Available offline/s)
  await browser('network', 'unroute')
  await browser('network', 'route', '**/api/media/**', '--abort')
  await click('Refresh')
  await see('Text only')
  await see('A weekend in Łódź')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /Seasons in the valley/)
  await browser('network', 'unroute')
  await online(false)
  await browser('reload')
  await see('Text only')
  await click('The second valley')
  await see('Early summer')
  assert.ok(await evaluate('!document.querySelector("footer button").disabled'))
  await click('Back')
  await online(true)
  await browser('wait', '--fn', 'document.querySelector("li")?.innerText.includes("Available offline")')
  const stop = n => `Array.from(document.querySelectorAll("article p")).find(p => p.innerText.startsWith("Stop ${n}."))`
  async function readTo(n) {
    await evaluate(`scrollBy(0, ${stop(n)}.getBoundingClientRect().top - 70)`)
    await browser('wait', '550')
  }
  async function delayProgressResponse() {
    await evaluate(`(() => {
      const send = window.fetch
      const pending = new Promise(resolve => { window.releaseProgress = resolve })
      window.fetch = async (...args) => {
        const response = await send(...args)
        if (response.url.endsWith('/progress')) {
          window.fetch = send
          await pending
        }
        return response
      }
    })()`)
  }
  async function openCity(at) {
    await browser('focus', 'button[aria-label="A weekend in Łódź"]')
    await browser('press', 'Enter')
    await see('Stop 60.')
    assert.ok(await evaluate(`Math.abs(${stop(at)}.getBoundingClientRect().top - 80) < 25`), 'Resume at stop ' + at)
  }
  async function synced(n) {
    for (let i = 0; i < 60; i++) {
      const current = (await owner.library()).articles.find(article => article.id === city)
      if (current.progress.paragraph === n) return
      await delay(50)
    }
    assert.fail('Expected synced paragraph ' + n)
  }
  await online(false)
  await browser('reload')
  await see('A weekend in Łódź')
  await browser('focus', 'button[aria-label="A weekend in Łódź"]')
  await browser('press', 'Enter')
  await see('Stop 60.')
  await readTo(24)
  await browser('reload')
  await see('A weekend in Łódź')
  await openCity(24)
  await owner.post('/api/articles/' + city + '/progress', { base: 0, paragraph: 42 })
  await browser('reload')
  await online(true)
  await browser('wait', '--fn', '!document.body.innerText.includes("Offline ·")')
  await browser('wait', '--fn', `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/articles/${city}/progress'))`)
  await openCity(42)
  await online(false)
  await readTo(12)
  await browser('reload')
  await see('A weekend in Łódź')
  await openCity(12)
  await online(true)
  await synced(12)
  await readTo(10)
  await synced(10)
  await browser('reload')
  await see('A weekend in Łódź')
  await openCity(10)
  await delayProgressResponse()
  await readTo(20)
  await synced(20)
  await readTo(15)
  await evaluate('window.releaseProgress()')
  await synced(15)
  await delayProgressResponse()
  await readTo(16)
  await synced(16)
  await online(false)
  await evaluate(`scrollBy(0, ${stop(21)}.getBoundingClientRect().top - 70)`)
  await browser('reload')
  await see('A weekend in Łódź')
  await openCity(21)
  await online(true)
  await synced(21)
  await online(false)
  await readTo(19)
  await owner.post('/api/organize', { action: 'delete', id: city, confirmed: true, archived: false })
  await browser('reload')
  await online(true)
  await browser('wait', '--fn', '!document.body.innerText.includes("weekend")')
  await online(false)
  await browser('reload')
  await see('The second valley')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /weekend/)
  console.log('Offline browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
