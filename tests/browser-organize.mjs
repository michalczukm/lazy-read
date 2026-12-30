import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn, save } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const menu = name => click('Actions for example.org/' + name)
const order = async (...names) => {
  const links = "Array.from(document.querySelectorAll('main li strong'), el => el.innerText)"
  const expected = names.map(name => 'example.org/' + name)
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
  assert.equal(await browser('get', 'text', 'h1'), 'Inbox')
  assert.match(await browser('snapshot', '-i'), /Actions for example.org\/older/)
  await menu('older')
  assert.equal(await evaluate('document.activeElement.innerText'), 'Add to Up next')
  await browser('press', 'Enter')
  await order('older', 'newer')
  await browser('wait', '--fn', 'document.activeElement.ariaLabel === "Actions for example.org/older"')
  await browser('reload')
  await order('older', 'newer')
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))

  await menu('newer')
  await click('Add to Up next')
  await browser('wait', '--fn', 'document.querySelectorAll("section[aria-labelledby=up-next] li").length === 2')
  await menu('older')
  await browser('press', 'ArrowDown')
  assert.equal(await evaluate('document.activeElement.innerText'), 'Move down')
  await browser('press', 'Enter')
  await order('newer', 'older')
  await menu('older')
  await click('Move up')
  await order('older', 'newer')

  await browser('set', 'offline', 'on')
  await menu('older')
  await click('Archive article')
  await order('newer')
  await browser('reload')
  await order('newer')
  await click('Archive')
  await order('older')
  await menu('older')
  await click('Restore to Inbox')
  await order()
  await click('Inbox')
  await order('newer', 'older')
  assert.equal(await browser('get', 'count', 'section[aria-labelledby=up-next] li'), '1')
  await browser('set', 'offline', 'off')
  await menu('newer')
  await click('Archive article')
  await order('older')
  await save('https://example.org/newer')
  await order('newer', 'older')
  assert.equal(await browser('get', 'count', '#up-next'), '0')
  await menu('newer')
  await click('Delete')
  assert.equal(await evaluate('document.activeElement.innerText'), 'Cancel')
  await click('Cancel')
  await order('newer', 'older')
  await menu('newer')
  await click('Delete')
  await click('Delete article')
  await order('older')
  await browser('wait', '--fn', '!document.querySelector(".undo")')
  for (let i = 0; i < 50 && (await owner.library()).articles.length > 1; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const { articles } = await owner.library()
  assert.equal(articles.length, 1)
  assert.equal(articles[0].archived, false)
  assert.equal(articles[0].upNext, null)
  console.log('Inbox priorities, offline archive and delete passed.')
} finally {
  await browser('close')
  await app.close()
}
