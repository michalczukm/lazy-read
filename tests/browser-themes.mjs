import assert from 'node:assert/strict'
import { browser, click, evaluate, seedLegacyNote } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
const choices = '[aria-label="Theme"] button'
const background = () => evaluate('getComputedStyle(document.documentElement).backgroundColor')
const light = 'rgb(251, 250, 245)'
const nord = 'rgb(46, 52, 64)'
const dracula = 'rgb(40, 42, 54)'

async function picker(selected) {
  const buttons = await evaluate(`Array.from(document.querySelectorAll('${choices}'), button => ({
    name: button.innerText.replace(/^Aa\\s*/, ''), pressed: button.ariaPressed,
    size: Math.min(button.offsetWidth, button.offsetHeight),
  }))`)
  assert.deepEqual(buttons.map(b => b.name), ['Light', 'Dark', 'Gruvbox Dark', 'Nord', 'Solarized Dark', 'Dracula'])
  assert.deepEqual(buttons.filter(b => b.pressed === 'true').map(b => b.name), [selected])
  assert.ok(buttons.every(b => b.size >= 48))
}

async function resize(panel) {
  await evaluate("document.documentElement.style.fontSize = '200%'")
  const fits = await evaluate(`document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector('${panel}').scrollWidth <= document.querySelector('${panel}').clientWidth`)
  assert.ok(fits, panel + ' at 200%')
  if (panel === '.text-settings') {
    const remaining = await evaluate('innerHeight - document.querySelector(".text-settings").getBoundingClientRect().bottom')
    assert.ok(remaining >= 100, 'Keep room to compare themes on the article')
  }
  await evaluate("document.documentElement.style.fontSize = ''")
}

try {
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await browser('wait', '[aria-label=Local]')
  assert.equal(await background(), light)
  await click('Local')
  await browser('wait', 'input[type=url]')
  await seedLegacyNote('A long walk\n' + 'Down the lane and through the woods.\n'.repeat(60))
  await click('Settings')
  await picker('Light')
  await resize('dialog')
  await browser('focus', choices + ':first-child')
  await browser('press', 'Tab')
  await browser('press', 'Space')
  await picker('Dark')
  assert.ok(await evaluate('document.activeElement.matches(":focus-visible") && parseInt(getComputedStyle(document.activeElement).outlineWidth) >= 3'))
  await click('Nord')
  await picker('Nord')
  assert.equal(await background(), nord)
  await click('Close settings')
  await click('Dark mode')
  assert.equal(await background(), light)
  await browser('wait', '--fn', '!!navigator.serviceWorker.controller')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await browser('wait', 'input[type=url]')
  await click('Dark mode')
  assert.equal(await background(), nord)
  await browser('reload')
  await browser('wait', 'input[type=url]')
  assert.equal(await background(), nord)
  await click('A long walk')
  await browser('wait', 'article .prose p')
  await evaluate('document.fonts.ready.then(() => scrollTo(0, 900))')
  await browser('wait', 'nav.tucked')
  await evaluate('document.querySelector("article").click()')
  await browser('wait', '--fn', 'document.querySelector("nav").getBoundingClientRect().top === 0')
  await click('Text settings')
  await picker('Nord')
  const y = await evaluate('scrollY')
  await click('Dracula')
  await picker('Dracula')
  assert.equal(await background(), dracula)
  await click('Dark mode')
  assert.equal(await background(), light)
  await click('Dark mode')
  assert.equal(await background(), dracula)
  assert.equal(await evaluate('scrollY'), y)
  await resize('.text-settings')
  await click('Back')
  assert.equal(await background(), dracula)
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => !r.name.includes("/api/"))'))
  console.log('Reading themes, preferred dark theme and offline reload passed.')
} finally {
  await browser('close')
  await app.close()
}
