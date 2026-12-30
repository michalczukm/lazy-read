import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { publisher } from './publisher.mjs'

const png = await readFile('web/public/icon-192.png')
const directory = Buffer.from([0, 0, 1, 0, 1, 0, 192, 192, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0])
directory.writeUInt32LE(png.length, 14)
let requests = 0
const app = await serve(publisher(url => {
  assert.equal(url.href, 'https://publisher.test/favicon.ico')
  const icon = ++requests === 1 ? Buffer.concat([directory, png.subarray(0, 1)]) : Buffer.concat([directory, png])
  return new Response(icon, { headers: { 'content-type': 'image/x-icon' } })
}))

const icon = 'document.querySelector(".article-link img")?.naturalWidth === 192'

function cacheStatus() {
  return evaluate(`navigator.locks.request('icon:https://publisher.test', async () =>
    (await caches.match('https://publisher.test/'))?.status ?? null)`)
}

async function revisitAfter(ms) {
  await click('Archive')
  await evaluate(`Date.now = () => window.start + ${ms}`)
  await click('Inbox')
}

async function remove(title) {
  await click('Actions for ' + title)
  await click('Delete')
  await click('Delete article')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
}

try {
  await browser('--args', '--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn()
  await evaluate(`(() => {
    window.start = Date.now()
    const send = window.fetch
    window.attempts = 0
    window.fetch = (...args) => {
      if (args[0] === '/api/assist?icon' && ++window.attempts === 1) return Promise.resolve(new Response(null, {status: 429}))
      return send(...args)
    }
  })()`)
  await app.seedLegacy('https://publisher.test/first', 'First story')
  await app.seedLegacy('https://publisher.test/second', 'Second story')
  await evaluate("window.dispatchEvent(new Event('online'))")
  await browser('wait', '--fn', 'window.attempts >= 1')
  assert.equal(await cacheStatus(), 204)
  assert.equal(await evaluate('window.attempts'), 1)
  assert.equal(await browser('get', 'text', 'li:first-child .site-icon'), 'P')
  await revisitAfter(120_000)
  await browser('wait', '--fn', 'window.attempts >= 2')
  assert.equal(await cacheStatus(), 204)
  assert.equal(await evaluate('window.attempts'), 2)
  assert.equal(await browser('get', 'count', '.site-icon img'), '0')
  await revisitAfter(2 * 86_400_000)
  await browser('wait', '--fn', 'document.querySelectorAll(".site-icon img").length === 2')
  await browser('wait', '--fn', icon)
  await browser('set', 'offline', 'on')
  await click('Actions for First story')
  await click('Add to Up next')
  await browser('wait', '--fn', 'document.querySelector("[aria-labelledby=up-next] img")?.naturalWidth === 192')
  await click('Actions for Second story')
  await click('Archive article')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await click('Search')
  await browser('find', 'role', 'searchbox', 'fill', 'story')
  await browser('wait', '--fn', 'document.querySelectorAll(".site-icon img").length === 2')
  await click('Done')
  await remove('First story')
  await click('Archive')
  await browser('wait', '--fn', icon)
  assert.equal(requests, 2)
  await remove('Second story')
  await browser('wait', '--fn', '!document.querySelector(".undo")')
  assert.equal(await cacheStatus(), null)
  console.log('Site icons recover after throttling and bad data, stay offline across lists and clear on last deletion.')
} finally {
  await browser('close')
  await app.close()
}
