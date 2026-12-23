import assert from 'node:assert/strict'
import { browser, click, evaluate, seedLegacyNote } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
async function order(heading, expected) {
  const titles = `Array.from(document.querySelectorAll('section[aria-labelledby="${heading}"] strong'), el => el.innerText)`
  await browser('wait', '--fn', `JSON.stringify(${titles}) === '${JSON.stringify(expected)}'`)
}
async function drag(title, target, offset = 0, cancel = false) {
  const box = await evaluate(`document.querySelector('[aria-label="Drag ${title}"]').getBoundingClientRect().toJSON()`)
  const y = await evaluate(`document.querySelector('${target}').getBoundingClientRect().top + ${offset}`)
  const x = String(Math.round(box.x + box.width / 2))
  await browser('mouse', 'move', x, String(Math.round(box.y + box.height / 2)))
  await browser('mouse', 'down')
  await browser('mouse', 'move', x, String(Math.round(y)))
  if (cancel) await browser('press', 'Escape')
  await browser('mouse', 'up')
}
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '390', '844')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await browser('set', 'offline', 'on')
  for (const title of ['Autumn', 'Winter', 'Spring']) {
    await seedLegacyNote(title)
    await browser('wait', `[aria-label="${title}"]`)
  }
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  assert.match(await browser('snapshot', '-i'), /Drag Winter/)
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[aria-label="Drag Winter"]')).touchAction`), 'none')
  await drag('Winter', '#recent', -20, true)
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  await drag('Winter', '#recent', -20)
  await order('up-next', ['Winter'])
  await drag('Autumn', '[aria-label="Winter"]', 2)
  await order('up-next', ['Autumn', 'Winter'])
  await order('recent', ['Spring'])
  await drag('Winter', '[aria-label="Autumn"]', 2)
  await order('up-next', ['Winter', 'Autumn'])
  await drag('Winter', '[aria-label="Spring"]', 2)
  await order('up-next', ['Autumn'])
  await order('recent', ['Spring', 'Winter'])
  await browser('reload')
  await browser('wait', '[aria-label="Autumn"]')
  await order('up-next', ['Autumn'])
  await click('Actions for Autumn')
  await click('Return to Recently saved')
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  await browser('wait', '--fn', 'document.activeElement.ariaLabel === "Actions for Autumn"')
  assert.equal(await browser('get', 'count', '#up-next'), '0')
  console.log('Offline drag and drop priorities passed.')
} finally {
  await browser('close')
  await app.close()
}
