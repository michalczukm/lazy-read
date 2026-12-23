import assert from 'node:assert/strict'
import { browser, save, seedLegacyNote, signIn, see } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { illustration, publisher, waitForArticle } from './publisher.mjs'

const app = await serve(publisher(illustration))

try {
  const owner = await login(app)
  await browser('open', app.url)
  await signIn(app.password)
  await browser('set', 'offline', 'on')
  await save('https://publisher.test/' + 'ą'.repeat(1700))
  await see('Enter one public HTTPS article URL.')
  await seedLegacyNote('Quotations\n' + '"'.repeat(260000))
  await see('Quotations')
  await save('https://publisher.test/reading')
  await see('publisher.test/reading')
  assert.deepEqual((await owner.library()).articles, [])
  await browser('set', 'offline', 'off')
  await browser('wait', '--fn', '/Seasons in the valley|Could not sync/.test(document.body.innerText)')
  await waitForArticle(owner, a => a.title === 'Seasons in the valley')
  const { articles } = await owner.library()
  assert.deepEqual(articles.map(a => a.title), ['Seasons in the valley', 'Quotations'])
  const copy = await (await owner.get('/api/articles/' + articles[1].id)).json()
  assert.equal(copy.html, '<p>Quotations</p><p>' + '"'.repeat(260_000) + '</p>')
  console.log('Offline saves at the input limits reached Cloud.')
} finally {
  await browser('close')
  await app.close()
}
