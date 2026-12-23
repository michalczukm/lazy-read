import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { hash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { browser, click, evaluate, save, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { html, illustrated, illustration, page, publisher } from './publisher.mjs'

const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
  '-nodes', '-subj', '/CN=publisher.test', '-keyout', '-', '-out', '-'], { stdio: ['ignore', 'pipe', 'ignore'] })
const key = new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' })
const gallery = illustrated.replaceAll('Seasons in the valley', 'Two seasons')
  .replace('/missing.png', '/blocked.png')
const pages = new Map([
  ['/gallery', gallery],
  ['/forbidden', gallery.replaceAll('Two seasons', 'Forbidden image').replace('/blocked.png', '/forbidden.png')],
  ['/long', page('Long gallery', '<p>' + 'x'.repeat(1_498_500) + '</p>' +
    '<img src="/valley.png" alt="Map"><img src="/blocked.png" alt="Bay">'.repeat(10))],
])
const direct = []
const site = createServer({ key: pem, cert: pem }, async (request, response) => {
  direct.push({ path: request.url, headers: request.headers })
  const fixture = pages.has(request.url) ? html(pages.get(request.url)) : illustration({ pathname: request.url })
  if (!['/denied', '/blocked.png'].includes(request.url)) response.setHeader('Access-Control-Allow-Origin', '*')
  response.writeHead(request.url === '/forbidden.png' ? 403 : fixture.status, Object.fromEntries(fixture.headers))
  response.end(Buffer.from(await fixture.arrayBuffer()))
})
site.listen(0, '127.0.0.1')
await once(site, 'listening')
const assisted = []
const app = await serve(publisher(url => {
  assisted.push(url.pathname)
  if (url.pathname === '/denied') return html(page('The lighthouse', '<p>High towers near the water.</p>'))
  if (pages.has(url.pathname)) return html(pages.get(url.pathname))
  if (['/blocked.png', '/forbidden.png'].includes(url.pathname)) return illustration({ pathname: '/valley.png' })
  return new Response(null, { status: 404 })
}))
try {
  const flags = [`--host-resolver-rules=MAP publisher.test 127.0.0.1:${site.address().port}`,
    '--ignore-certificate-errors-spki-list=' + hash('sha256', key, 'base64')]
  await browser('--args', flags.join(','), 'open', app.url)
  await browser('wait', '[aria-label=Local]')
  await browser('wait', '--fn', '!!navigator.serviceWorker.controller')
  const shell = await evaluate(`caches.keys().then(async names =>
    (await (await caches.open(names[0])).keys()).map(request => request.url))`)
  const worker = shell.find(url => url.includes('/assets/acquire-'))
  assert.ok(worker, 'The acquisition worker is part of the installed app')
  const policy = async url => (await fetch(url)).headers.get('Content-Security-Policy')
  assert.match(await policy(app.url), /connect-src 'self';/)
  assert.match(await policy(worker), /connect-src https:/)
  assert.equal(await evaluate('document.querySelector("input[type=checkbox]")?.checked'), true)
  assert.match(await browser('get', 'text', 'main'), /server.*once/is)
  await browser('click', 'input[type=checkbox]')
  await click('Local')
  await browser('wait', 'input[type=url]:enabled')
  await save('https://publisher.test/reading')
  await see('Available offline')
  assert.deepEqual(direct.map(r => r.path).sort(), ['/missing.png', '/reading', '/valley.png'])
  assert.ok(direct.every(({ headers }) =>
    headers['sec-fetch-mode'] === 'cors' && !headers.cookie && !headers.authorization && !headers.referer))
  assert.deepEqual(assisted, [])
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Available offline')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.match(await browser('get', 'text', 'article'), /Early summer.*Snow returns.*By December/s)
  await click('Back')
  await browser('set', 'offline', 'on')
  await see('Links will download')
  await browser('wait', 'input[type=url]')
  await save('https://publisher.test/denied')
  await see('publisher.test/denied')
  await see('Waiting for connection')
  assert.equal(direct.length, 3)
  assert.deepEqual(assisted, [])
  await evaluate(`(() => {
    const send = window.fetch
    window.fetch = (...args) => {
      if (args[1]?.method !== 'HEAD') return send(...args)
      window.fetch = send
      window.probe = args
      return Promise.reject(new TypeError('Still offline'))
    }
  })()`)
  await browser('set', 'offline', 'off')
  await see('Download interrupted')
  assert.deepEqual(await evaluate('[window.probe[0], window.probe[1].credentials]'), ['/', 'omit'])
  await evaluate("window.dispatchEvent(new Event('online'))")
  await see('Reader unavailable')
  assert.equal(direct.at(-1).path, '/denied')
  assert.deepEqual(assisted, [])
  await click('Settings')
  await browser('wait', 'dialog[open]')
  assert.equal(await evaluate('document.querySelector("dialog input[type=checkbox]").checked'), false)
  await browser('click', 'dialog input[type=checkbox]')
  await click('Close settings')
  await click('Retry')
  await see('The lighthouse')
  assert.deepEqual(assisted, ['/denied'])
  assert.deepEqual(direct.slice(3).map(r => r.path), ['/denied', '/denied', '/denied'])
  await browser('set', 'offline', 'on')
  await see('Links will download')
  await save('https://publisher.test/gallery')
  await see('publisher.test/gallery')
  await save('https://publisher.test/unavailable')
  await see('publisher.test/unavailable')
  await save('https://publisher.test/timeout')
  await see('publisher.test/timeout')
  await evaluate(`(() => {
    const send = window.fetch
    window.attempts = 0
    window.fetch = async (...args) => {
      if (args[0] === '/api/assist') {
        const { url } = JSON.parse(args[1].body)
        if (url.endsWith('/timeout')) {
          window.attempts++
          throw new DOMException('Timed out', 'TimeoutError')
        }
        if (url.endsWith('/gallery')) {
          window.fetch = send
          return new Response(null, { status: 429 })
        }
      }
      return send(...args)
    }
  })()`)
  await browser('set', 'offline', 'off')
  await see('More downloads will start in a minute.')
  assert.equal(await evaluate('window.attempts'), 1)
  assert.equal(await browser('get', 'count', 'a[href$="/timeout"] + button'), '1')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /Two seasons/)
  await click('Refresh')
  await see('Reader unavailable')
  await see('Two seasons')
  assert.deepEqual(assisted.sort(), ['/blocked.png', '/denied', '/gallery', '/unavailable', '/valley.png'])
  await click('Two seasons')
  await browser('wait', '--fn', 'document.querySelectorAll("article img").length === 2')
  await browser('wait', '--fn', '[...document.querySelectorAll("article img")].every(img => img.naturalWidth > 0)')
  await click('Back')
  await save('https://publisher.test/forbidden')
  await see('Forbidden image')
  assert.ok(assisted.includes('/forbidden.png'))
  await click('Forbidden image')
  await browser('wait', '--fn', 'document.querySelectorAll("article img").length === 2')
  await click('Back')
  await save('https://publisher.test/long')
  await see('Long gallery')
  await click('Settings')
  await click('Export backup')
  await browser('wait', '--fn', '/Links without text|Could not export/.test(document.body.innerText)')
  assert.match(await browser('get', 'text', 'dialog'), /Links without text/)
  console.log('On-device imports, offline illustrations, opt-out and assisted retry passed.')
} finally {
  await browser('close').catch(() => {})
  site.closeAllConnections()
  site.close()
  await app.close()
}
