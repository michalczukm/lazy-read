import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const paragraphs = Array.from({ length: 60 }, (_, i) =>
  `<p>Chapter ${i + 1}. A sunny morning arrived and a small fox walked away.</p>`).join('')
const app = await serve(publisher(() => html(page('The ridge', paragraphs))))
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
const top = n => `document.querySelectorAll(".prose p")[${n - 1}].getBoundingClientRect().top`

async function resumeAt(n) {
  await see('Available offline')
  await click('The ridge')
  await browser('wait', '.prose p')
  await evaluate('document.fonts.ready.then(() => true)')
  assert.ok(await evaluate(`Math.abs(${top(n)} - 80) < 2`), 'Resume at chapter ' + n)
}

try {
  const owner = await login(app)
  const url = 'https://publisher.test/reading'
  await owner.post('/api/articles', { url })
  const { id } = await prepared(owner, url)
  await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 25 })
  await browser('open', app.url)
  await browser('set', 'viewport', '390', '844')
  await signIn(app.password)
  await resumeAt(25)

  await browser('tab', 'new', app.url)
  await see('Available offline')
  await click('Settings')
  await click('Stop syncing on this device')
  await click('Keep local copy')
  await see('Local library')
  await browser('tab', 'close')
  await browser('wait', '--fn', '!document.body.textContent.includes("Sign out") && !!document.querySelector(".prose p")')
  await evaluate(`scrollBy(0, ${top(13)} - 70)`)
  await browser('wait', 'nav.tucked')
  await browser('reload')
  await resumeAt(13)

  await browser('tab', 'new', app.url)
  await see('Available offline')
  await click('Settings')
  await click('Enable cloud sync')
  await browser('find', 'label', 'Password', 'fill', app.password)
  await click('Preview transfer')
  await see('Transfer and sync')
  await click('Transfer and sync')
  await see('Cloud library')
  assert.equal((await owner.library()).articles[0].progress.paragraph, 25)
  await browser('tab', 'close')
  await browser('wait', '--fn', `Math.abs(document.querySelectorAll('.prose p')[24]?.getBoundingClientRect().top - 80) < 2`)
  console.log('An open reader saves Local progress and resumes at the farther paragraph after merging.')
} finally {
  await browser('close')
  await app.close()
}
