import assert from 'node:assert/strict'
import { browser, click, evaluate, seedLegacyNote, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
async function order(heading, expected) {
  const titles = `Array.from(document.querySelectorAll('section[aria-labelledby="${heading}"] strong'), el => el.innerText)`
  await browser('wait', '--fn', `JSON.stringify(${titles}) === '${JSON.stringify(expected)}'`)
}

async function action(title, label) {
  await click('Actions for ' + title)
  await click(label)
  await browser('wait', '--fn', '!document.querySelector("dialog")')
}

try {
  await browser('open', app.url)
  await browser('set', 'viewport', '390', '844')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await browser('set', 'offline', 'on')
  for (const title of ['Autumn', 'Winter', 'Spring']) await seedLegacyNote(title)
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  assert.doesNotMatch(await browser('snapshot', '-i'), /Drag Winter/)
  await action('Autumn', 'Archive article')
  await order('recent', ['Spring', 'Winter'])
  await click('Undo')
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  await action('Winter', 'Add to Up next')
  await order('up-next', ['Winter'])
  await click('Undo')
  await order('recent', ['Spring', 'Winter', 'Autumn'])
  await action('Winter', 'Add to Up next')
  await action('Autumn', 'Add to Up next')
  await order('up-next', ['Winter', 'Autumn'])
  assert.doesNotMatch(await browser('snapshot', '-i'), /button "Reorder"/)
  await action('Autumn', 'Move up')
  await order('up-next', ['Autumn', 'Winter'])
  await click('Undo')
  await order('up-next', ['Winter', 'Autumn'])
  await click('Actions for Winter')
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".article-menu button"), b => b.innerText)'), ['Unpin', 'Move down', 'Archive', 'Delete'])
  assert.ok(await evaluate(`(() => {
    const trigger = document.querySelector('.dots[aria-expanded=true]').getBoundingClientRect()
    const menu = document.querySelector('.article-menu').getBoundingClientRect()
    return Math.abs(menu.top - trigger.bottom - 3) < 1 && Math.abs(menu.right - trigger.right) <= 5
  })()`))
  await browser('press', 'Escape')
  await browser('wait', '--fn', 'document.activeElement.ariaLabel === "Actions for Winter"')
  await action('Winter', 'Unpin')
  await order('up-next', ['Autumn'])
  await click('Undo')
  await order('up-next', ['Winter', 'Autumn'])
  await action('Winter', 'Archive article')
  await order('up-next', ['Autumn'])
  await click('Undo')
  await order('up-next', ['Winter', 'Autumn'])
  await click('Actions for Winter')
  await click('Delete')
  await click('Delete article')
  await order('up-next', ['Autumn'])
  await browser('wait', '--fn', 'document.activeElement.innerText === "Undo"')
  await action('Spring', 'Add to Up next')
  await order('up-next', ['Autumn', 'Spring'])
  await browser('wait', '--fn', 'document.querySelectorAll(".undo").length === 2')
  await browser('click', '.undo:last-child button')
  await order('up-next', ['Autumn'])
  await browser('reload')
  await see('Deleted')
  await click('Undo')
  await order('up-next', ['Winter', 'Autumn'])
  await action('Spring', 'Add to Up next')
  await action('Winter', 'Move down')
  await order('up-next', ['Autumn', 'Winter', 'Spring'])
  await click('Winter')
  await browser('wait', 'article .prose p')
  console.log('Offline anchored menus, reordering and undo across reload passed.')
} finally {
  await browser('close')
  await app.close()
}
