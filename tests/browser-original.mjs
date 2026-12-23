import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { login } from './client.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const paragraphs = Array.from({ length: 30 }, (_, i) =>
  `<p>Day ${i + 1}. The way to the valley runs along the river for half a mile before crossing the bridge.</p>`).join('')
const app = await serve(publisher(url => url.pathname === '/restricted'
  ? html(page('The high road', paragraphs), { 'x-frame-options': 'SAMEORIGIN' })
  : html(page('The river walk', paragraphs))))
const url = 'https://publisher.test/walk'
const restricted = 'https://publisher.test/restricted'
const marker = 'Array.from(document.querySelectorAll("article p")).find(p => p.innerText.startsWith("Day 14."))'
const position = () => evaluate(`${marker}.getBoundingClientRect().top`)
async function checkSwitch() {
  const box = await evaluate(`(() => {
    const group = document.querySelector('dialog[open] .view-switch') ?? document.querySelector('nav > .view-switch')
    const { left, width, top } = group.getBoundingClientRect()
    return { center: left + width / 2, middle: innerWidth / 2, top, width, overflow: document.body.scrollWidth > innerWidth }
  })()`)
  assert.ok(Math.abs(box.center - box.middle) < 1, JSON.stringify(box))
  assert.equal(box.overflow, false)
  return box
}

try {
  const owner = await login(app)
  for (const link of [url, restricted]) {
    await owner.post('/api/articles', { url: link })
    await prepared(owner, link)
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '640')
  await signIn(app.password)
  await browser('wait', '[aria-label="The high road"]')
  await click('The high road')
  await browser('wait', 'article p')
  assert.equal(await browser('get', 'count', 'nav a[href="' + restricted + '"][target="_blank"]'), '1')
  assert.ok(await evaluate(`document.querySelector('nav').offsetHeight < 90`))
  await checkSwitch()
  const targets = await evaluate(`[...document.querySelectorAll('nav button, nav a')]
    .map(control => [control.offsetWidth, control.offsetHeight])`)
  assert.ok(targets.every(([width, height]) => width >= 48 && height >= 48), JSON.stringify(targets))
  await click('Back')
  await browser('wait', 'button[aria-label="The river walk"]')
  await browser('network', 'route', url, '--body', 'Live river conditions')
  await click('The river walk')
  await browser('wait', 'article p')
  assert.match(await browser('get', 'text', 'nav'), /Reader/)
  assert.equal(await browser('get', 'count', 'iframe'), '0')
  await evaluate(`${marker}.scrollIntoView()`)
  await browser('wait', '300')
  await browser('mouse', 'move', '160', '340')
  await browser('mouse', 'down')
  await browser('mouse', 'up')
  await browser('wait', '--fn', 'document.querySelector("nav").getBoundingClientRect().top >= 0')
  const before = await position()
  const reader = await checkSwitch()
  await click('Original')
  await browser('wait', 'iframe')
  await browser('wait', '--load', 'load')
  assert.deepEqual(await checkSwitch(), reader)
  assert.match(await browser('snapshot'), /Live river conditions/)
  assert.ok(await evaluate(`document.querySelector('dialog header').offsetHeight < 100`))
  assert.match(await browser('get', 'text', 'dialog'), /publisher\.test/)
  assert.match(await browser('get', 'text', 'dialog a'), /Open in browser/)
  assert.equal(await browser('get', 'attr', 'dialog a', 'href'), url)
  assert.equal(await browser('get', 'attr', 'iframe', 'src'), url)
  assert.ok(await evaluate(`document.querySelector('iframe[sandbox]')?.sandbox.length === 0`))
  await click('Reader')
  await browser('wait', '--fn', '!document.querySelector("iframe")')
  assert.equal(await position(), before)
  assert.deepEqual(await checkSwitch(), reader)
  await browser('focus', '.view-switch button')
  await browser('press', 'Shift+Tab')
  await browser('press', 'Tab')
  assert.ok(await evaluate(`document.activeElement.matches('.view-switch :focus-visible') &&
    getComputedStyle(document.activeElement).outlineStyle !== 'none'`))
  await browser('network', 'unroute', url)
  await browser('network', 'route', url, '--abort')
  await browser('set', 'viewport', '1024', '760')
  const desktop = await checkSwitch()
  await click('Original')
  await browser('wait', 'iframe')
  assert.deepEqual(await checkSwitch(), desktop)
  assert.match(await browser('snapshot'), /Open in browser/)
  assert.equal(await browser('get', 'attr', 'dialog a', 'href'), url)
  await browser('press', 'Escape')
  await browser('set', 'offline', 'on')
  await click('Original')
  assert.match(await browser('get', 'text', 'dialog'), /connection/i)
  assert.equal(await browser('get', 'count', 'iframe'), '0')
  await click('Reader')
  assert.match(await browser('get', 'text', 'article'), /Day 14/)
  await browser('set', 'offline', 'off')
  console.log('Reader and Original browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
