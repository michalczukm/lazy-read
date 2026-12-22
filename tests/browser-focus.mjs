import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { login } from './client.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const paragraphs = Array.from({ length: 60 }, (_, i) =>
  `<p>Stop ${i + 1}. After leaving the mountains we followed the river down to the sea on a bright morning.</p>`).join('')
const title = 'The journey home'
const app = await serve(publisher(url => html(page(url.pathname === '/long' ? title : 'Timetable ' + url.pathname,
  url.pathname === '/long' ? paragraphs + `<pre><code>${'train'.repeat(100)}</code></pre>` : '<p>Leaving at noon.</p>'))))
const wait = expression => browser('wait', '--fn', expression)
const stop = 'Array.from(document.querySelectorAll("article p")).find(p => p.innerText.startsWith("Stop 30."))'
const open = async () => {
  await click(title)
  await browser('wait', 'article pre')
}
try {
  const owner = await login(app)
  for (const name of ['long', 1, 2, 3, 4, 5, 6, 7]) {
    if (name !== 'long') {
      await app.seedLegacy('https://publisher.test/' + name, 'Timetable /' + name)
      continue
    }
    const url = 'https://publisher.test/' + name
    await owner.post('/api/articles', { url })
    await prepared(owner, url)
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '640')
  await signIn(app.password)
  await browser('wait', '[aria-label="The journey home"]')
  await evaluate('scrollTo(0, document.body.scrollHeight)')
  const inboxY = await evaluate('scrollY')
  assert.ok(inboxY > 200)
  await open()
  assert.doesNotMatch(await evaluate('document.body.innerText'), /Sign out/)
  await evaluate(`${stop}.scrollIntoView()`)
  await browser('wait', '300')
  assert.ok(await evaluate('document.querySelector("nav").getBoundingClientRect().bottom <= 0'))
  await browser('mouse', 'move', '160', '340')
  await browser('mouse', 'down')
  await browser('mouse', 'up')
  await wait('document.querySelector("nav").getBoundingClientRect().top >= 0')
  await click('Dark mode')
  const size = () => evaluate('parseFloat(getComputedStyle(' + stop + ').fontSize)')
  const spacing = () => evaluate('parseFloat(getComputedStyle(' + stop + ').lineHeight)')
  const start = await size()
  await click('Text settings')
  await click('Increase text size')
  await click('Increase text size')
  const larger = await size()
  assert.ok(larger > start)
  const before = await spacing()
  await click('Increase line spacing')
  const taller = await spacing()
  assert.ok(taller > before)
  await click('Text settings')
  const inView = () => evaluate(`Math.abs(${stop}.getBoundingClientRect().top) < 150`)
  assert.ok(await inView())
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await click('Back')
  assert.equal(await evaluate('scrollY'), inboxY)
  await browser('reload')
  await browser('wait', 'input[type=url]')
  await open()
  assert.ok(await inView())
  assert.equal(await size(), larger)
  assert.equal(await spacing(), taller)
  assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'), 'dark')
  await evaluate('scrollTo(0, document.body.scrollHeight)')
  await wait('scrollY + innerHeight >= document.documentElement.scrollHeight - 1')
  assert.equal((await owner.library()).articles.at(-1).archived, false)
  assert.match(await evaluate('document.body.innerText'), /Archive article/)
  await click('Archive article')
  await browser('wait', 'input[type=url]')
  await click('Archive')
  await open()
  assert.ok(await evaluate('scrollY > document.body.scrollHeight * 0.8'))
  await evaluate(`${stop}.scrollIntoView()`)
  await browser('mouse', 'move', '160', '340')
  await browser('mouse', 'down')
  await browser('mouse', 'up')
  await wait('document.querySelector("nav").getBoundingClientRect().top >= 0')
  await click('Back')
  await click('Actions for ' + title)
  await click('Restore to Inbox')
  await wait('!document.querySelector("dialog[open]")')
  await click('Inbox')
  await open()
  assert.ok(await inView())
  console.log('Focus reader browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
