import assert from 'node:assert/strict'
import { browser, evaluate, signIn, save } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
const menu = name => click('Actions for example.org/' + name)
const order = async (...names) => {
  const links = "Array.from(document.querySelectorAll('main li a[href^=https]'), a => a.href)"
  const expected = names.map(name => 'https://example.org/' + name)
  await browser('wait', '--fn', `JSON.stringify(${links}) === '${JSON.stringify(expected)}'`)
}

const app = await serve()
try {
  const owner = await login(app)
  for (const name of ['older', 'newer']) {
    await owner.post('/api/articles', { url: 'https://example.org/' + name })
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn(app.password)
  await order('newer', 'older')
  assert.match(await browser('snapshot', '-i'), /Actions for example.org\/older/)
  await menu('older')
  assert.equal(await evaluate('document.activeElement.innerText'), 'Move up')
  await browser('press', 'Enter')
  await order('older', 'newer')
  await browser('reload')
  await order('older', 'newer')
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))

  await menu('older')
  const { articles: [older, newer] } = await owner.library()
  await owner.post('/api/organize', { action: 'up', id: newer.id, neighbor: older.id })
  await click('Move down')
  await browser('wait', '[role=alert]')
  await order('older', 'newer')
  await click('Refresh')
  await order('newer', 'older')

  await browser('set', 'offline', 'true')
  await menu('older')
  await click('Archive article')
  await browser('wait', '[role=alert]')
  await order('newer', 'older')
  await browser('set', 'offline', 'false')
  await click('Refresh')
  await browser('wait', '--fn', '!document.querySelector("dialog[open]")')

  await menu('older')
  await click('Archive article')
  await order('newer')
  await click('Archive')
  await order('older')
  await menu('older')
  await click('Restore to queue')
  await order()
  await click('Queue')
  await order('older', 'newer')
  await menu('newer')
  await click('Archive article')
  await order('older')
  await save('https://example.org/newer')
  await order('newer', 'older')
  await menu('newer')
  await click('Delete')
  assert.equal(await evaluate('document.activeElement.innerText'), 'Cancel')
  await click('Cancel')
  await order('newer', 'older')
  await menu('newer')
  await click('Delete')
  await click('Delete permanently')
  await order('older')
  assert.equal((await owner.library()).articles.length, 1)
  console.log('Queue and archive browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
