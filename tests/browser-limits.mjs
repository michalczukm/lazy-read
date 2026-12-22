import assert from 'node:assert/strict'
import { browser, click, evaluate, save, signIn, see } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { illustration, publisher } from './publisher.mjs'

const app = await serve(publisher(illustration))

try {
  const owner = await login(app)
  await browser('open', app.url)
  await signIn(app.password)
  await browser('set', 'offline', 'on')
  await evaluate(`Object.defineProperty(navigator, 'clipboard', { value: { readText: () => window.pasted } })`)
  await evaluate(`window.pasted = 'https://publisher.test/' + 'ą'.repeat(1700)`)
  await click('Paste & Save')
  await see('Enter one public HTTPS article URL.')
  await evaluate(`window.pasted = 'Quotations\\n' + '"'.repeat(260000); true`)
  await click('Paste & Save')
  await see('Quotations')
  await save('https://publisher.test/reading')
  await see('publisher.test/reading')
  assert.deepEqual((await owner.library()).articles, [])
  await browser('set', 'offline', 'off')
  await browser('wait', '--fn', '/Seasons in the valley|Could not sync/.test(document.body.innerText)')
  await browser('wait', '--fn', `fetch('/api/library').then(r => r.json()).then(data =>
    data.articles[0]?.title === "Seasons in the valley")`)
  const { articles } = await owner.library()
  assert.deepEqual(articles.map(a => a.title), ['Seasons in the valley', 'Quotations'])
  const copy = await (await owner.get('/api/articles/' + articles[1].id)).json()
  assert.equal(copy.html, '<p>Quotations</p><p>' + '"'.repeat(260_000) + '</p>')
  console.log('Offline saves at the input limits reached Cloud.')
} finally {
  await browser('close')
  await app.close()
}
