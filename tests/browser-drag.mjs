import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, click, evaluate, seedLegacyNote, see, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const app = await serve()
const list = id => `Array.from(document.querySelectorAll('[aria-labelledby="${id}"] strong'), el => el.innerText)`

async function order(...expected) {
  await browser('wait', '--fn', `!document.querySelector('.drag-title') &&
    JSON.stringify(${list('up-next')}) === '${JSON.stringify(expected)}'`)
}

async function point(selector, fraction = 0.5) {
  const [x, y] = await evaluate(`(() => {
    const rect = document.querySelector('${selector}').getBoundingClientRect()
    return [rect.left + rect.width / 2, rect.top + rect.height * ${fraction}]
  })()`)
  await browser('mouse', 'move', String(Math.round(x)), String(Math.round(y)))
}

async function lift(title, touch = false) {
  const selector = `[aria-label="${title}"]`
  await point(selector)
  if (touch) {
    // Chromium requires a live pointer for capture, and agent-browser has no long press.
    await evaluate(`window.addEventListener('pointerdown', event => {
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
    }, { capture: true, once: true })`)
  }
  await browser('mouse', 'down')
  if (!touch) await point(selector, 0.3)
  await browser('wait', '.drag-title')
}

async function drop(selector, fraction) {
  await point(selector, fraction)
  await browser('mouse', 'up')
}

try {
  const owner = await login(app)
  await browser('open', app.url)
  await browser('set', 'viewport', '390', '844')
  await signIn(app.password)
  await browser('set', 'offline', 'on')
  await see('Offline ·')
  for (const title of ['Autumn', 'Winter', 'Spring']) await seedLegacyNote(title)

  await lift('Spring')
  await drop('[aria-label="Winter"]')
  await order()
  assert.deepEqual(await evaluate(list('recent')), ['Spring', 'Winter', 'Autumn'])
  await lift('Autumn', true)
  await drop('#up-next')
  await order('Autumn')
  await lift('Winter')
  await drop('[aria-label="Autumn"]', 0.8)
  await order('Autumn', 'Winter')
  await lift('Spring')
  await point('[aria-label="Winter"]', 0.8)
  await browser('wait', '.drop-gap:last-child')
  await point('[aria-label="Winter"]', 0.2)
  await browser('wait', '.drop-gap:nth-child(2)')
  await browser('mouse', 'up')
  await order('Autumn', 'Spring', 'Winter')
  await see('Added to Up next')
  await click('Undo')
  await order('Autumn', 'Winter')
  assert.deepEqual(await evaluate(list('recent')), ['Spring'])

  await lift('Winter')
  await point('#up-next')
  await browser('wait', '--fn', `${list('up-next')}[0] === 'Winter'`)
  await browser('press', 'Escape')
  await browser('mouse', 'up')
  await order('Autumn', 'Winter')
  await lift('Spring')
  await point('[aria-label="Autumn"]', 0.3)
  await browser('wait', '.drop-gap:first-child')
  await evaluate(`['pointermove', 'pointerup'].forEach(type => document.body.dispatchEvent(
    new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 0, clientY: 0, bubbles: true })
  ))`)
  await browser('mouse', 'up')
  await order('Autumn', 'Winter')
  await lift('Autumn')
  await drop('#recent')
  await order('Winter')
  assert.deepEqual(await evaluate(list('recent')), ['Spring', 'Autumn'])
  await click('Undo')
  await order('Autumn', 'Winter')
  await lift('Winter')
  await drop('[aria-label="Autumn"]', 0.2)
  await order('Winter', 'Autumn')
  await browser('reload')
  await order('Winter', 'Autumn')
  await browser('set', 'offline', 'off')
  await evaluate("window.dispatchEvent(new Event('online'))")
  const priorities = async () => (await owner.get('/api/priorities')).json()
  const expected = await evaluate(`Array.from(document.querySelectorAll('[aria-labelledby="up-next"] li'), el => el.dataset.id)`)
  const version = 7 // Three insertions, two undos, one unpin and one reorder. Cancelled drops must not sync.
  for (let i = 0; i < 50 && (await priorities()).version < version; i++) await delay(100)
  assert.deepEqual(await priorities(), { version, ids: expected })

  await lift('Spring')
  const [winter, autumn] = expected
  assert.equal((await owner.post('/api/priorities', { version, ids: [autumn, winter] })).status, 200)
  await evaluate("window.dispatchEvent(new Event('online'))")
  await browser('wait', '--fn', `${list('up-next')}[0] === 'Autumn'`)
  await evaluate('Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))).then(() => true)')
  await point('[aria-label="Autumn"]', 0.3)
  await browser('wait', '.drop-gap')
  await browser('mouse', 'up')
  await order('Spring', 'Autumn', 'Winter')
  console.log('Inbox drag, cancellation, Undo, offline reload and Cloud sync passed.')
} finally {
  await browser('close')
  await app.close()
}
