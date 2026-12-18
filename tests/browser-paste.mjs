import assert from 'node:assert/strict'
import { browser, click, evaluate, saveText, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await evaluate(`Object.defineProperty(navigator, 'clipboard', {value: {
    readText: async () => {
      window.reads++
      if (!window.pasted) throw new Error('Permission denied')
      return window.pasted
    }
  }})
  window.reads = 0`)
  await browser('wait', 'main button')
  assert.match(await browser('snapshot', '-i'), /"Local"/)
  await click('Local')
  await browser('wait', 'input[type=url]')
  await browser('set', 'offline', 'on')
  assert.equal(await evaluate('window.reads'), 0)
  await click('Paste & Save')
  await see('paste manually')
  assert.equal(await evaluate('window.reads'), 1)
  await saveText('Early snow\n\nRead <b>this</b> before winter.')
  await see('Available offline')
  assert.match(await browser('get', 'text', 'main li'), /1 min read · Today/)
  assert.equal(await browser('get', 'count', '[title="Available offline"] svg'), '1')
  assert.equal(await browser('get', 'count', '[title="Estimated reading time"] svg'), '1')
  assert.equal(await evaluate('window.reads'), 1)
  await click('Early snow')
  await browser('wait', 'article h1')
  assert.doesNotMatch(await browser('get', 'text', 'nav'), /Original/)
  assert.match(await browser('get', 'text', 'article'), /Read <b>this<\/b>/)
  await click('Archive article')
  await browser('wait', 'input[type=url]')
  await click('Archive')
  await see('Early snow')
  await click('Actions for Early snow')
  await click('Restore to Inbox')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await click('Inbox')
  await see('Early snow')
  await evaluate('window.pasted = "https://publisher.test/winter"')
  await click('Paste & Save')
  await see('publisher.test/winter')
  assert.equal(await evaluate('window.reads'), 2)
  await evaluate('window.pasted = "Cold winds\\n\\nThere is a chill in the air."')
  await click('Paste & Save')
  await see('Cold winds')
  assert.equal(await evaluate('window.reads'), 3)
  assert.equal(await browser('get', 'count', 'main li'), '3')
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => !r.name.includes("/api/"))'))
  await browser('reload')
  await see('Early snow')
  await see('Cold winds')
  await see('publisher.test/winter')
  console.log('Offline Paste & Save and manual capture passed.')
} finally {
  await browser('close')
  await app.close()
}
