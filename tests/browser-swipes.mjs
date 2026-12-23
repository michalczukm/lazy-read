import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, click, evaluate, seedLegacyNote, see, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

async function swipe(title, direction, distance = 110) {
  // agent-browser starts touch swipes at (200, 400) in Chromium.
  const target = await evaluate(`(() => {
    const row = document.querySelector('[aria-label="${title}"]')
    const { top, height } = row.getBoundingClientRect()
    scrollBy(0, top + height / 2 - 400)
    return document.elementFromPoint(200, 400)?.closest('li')?.querySelector('strong').innerText
  })()`)
  assert.equal(target, title)
  await browser('swipe', direction, String(distance))
}

async function order(...expected) {
  const titles = "Array.from(document.querySelectorAll('[aria-labelledby=up-next] strong'), el => el.innerText)"
  await browser('wait', '--fn', `JSON.stringify(${titles}) === '${JSON.stringify(expected)}'`)
}

async function openWinter() {
  const button = '[aria-label="Winter"]:enabled'
  await browser('wait', button)
  await evaluate(`document.querySelector('${button}').scrollIntoView({ block: 'center', behavior: 'instant' })`)
  // Chromium can suppress the click from a tap during the previous swipe’s fling.
  await browser('wait', '650')
  await browser('tap', button)
  await browser('wait', '.prose p')
}

for (const mode of ['Cloud', 'Local']) {
  const app = await serve()
  try {
    const owner = mode === 'Cloud' ? await login(app) : undefined
    await browser('open', app.url)
    await browser('set', 'viewport', '390', '480')
    if (owner) {
      await signIn(app.password)
    } else {
      await browser('wait', '[aria-label=Local]')
      await click('Local')
      await browser('wait', 'input[type=url]')
    }
    await seedLegacyNote('Winter\n' + 'Ice on the windows and snow on the ground.\n'.repeat(45))
    await seedLegacyNote('Autumn')
    await seedLegacyNote('Spring')
    if (owner) {
      for (let i = 0; i < 50 && (await owner.library()).articles.length < 3; i++) await delay(100)
      assert.equal((await owner.library()).articles.length, 3)
    }
    await browser('set', 'offline', 'on')
    await see('Offline ·')
    await swipe('Spring', 'up')
    assert.ok(await evaluate('scrollY > 50'))
    await swipe('Autumn', 'right', 40)
    await order()
    if (!owner) {
      // Keep this tab stale when the other tab updates the shared offline library.
      await evaluate("document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true)")
      await browser('tab', 'new', app.url)
      await browser('set', 'viewport', '390', '480')
      await browser('set', 'offline', 'on')
      await see('Offline ·')
    }
    await swipe('Winter', 'right')
    await order('Winter')
    await swipe('Spring', 'right')
    await order('Winter', 'Spring')
    if (!owner) {
      await browser('tab', 'close')
      await order()
    }
    await swipe('Winter', 'right')
    await order('Winter', 'Spring')
    assert.equal(await browser('get', 'count', 'li'), '3')
    await openWinter()
    const paragraph = "document.querySelectorAll('.prose p')[14].getBoundingClientRect().top"
    await evaluate(`scrollBy(0, ${paragraph} - 70)`)
    await browser('wait', 'nav.tucked')
    await evaluate("document.querySelector('[aria-label=Back]').click()")
    await order('Winter', 'Spring')

    await swipe('Winter', 'left')
    await see('Delete permanently')
    assert.equal(await browser('get', 'text', 'dialog h2'), 'Winter')
    assert.equal(await evaluate('document.activeElement.innerText'), 'Cancel')
    await click('Cancel')
    await order('Winter', 'Spring')
    await swipe('Autumn', 'left')
    await see('Delete permanently')
    assert.equal(await browser('get', 'text', 'dialog h2'), 'Autumn')
    await click('Delete permanently')
    await browser('wait', '--fn', 'document.querySelectorAll("li").length === 2')
    await browser('reload')
    await order('Winter', 'Spring')
    assert.equal(await browser('get', 'count', 'li'), '2')
    await openWinter()
    assert.ok(await evaluate(`Math.abs(${paragraph} - 80) < 2`))

    if (owner) {
      assert.equal((await owner.library()).articles.length, 3)
      await browser('set', 'offline', 'off')
      await evaluate("window.dispatchEvent(new Event('online'))")
      for (let i = 0; i < 50; i++) {
        const { articles } = await owner.library()
        if (articles.length === 2 && articles.every(a => a.upNext !== null) && articles.some(a => a.progress.paragraph)) break
        await delay(100)
      }
      const { articles } = await owner.library()
      articles.sort((a, b) => a.upNext - b.upNext)
      assert.deepEqual(articles.map(a => [a.title, a.upNext, a.progress.paragraph]), [['Winter', 0, 15], ['Spring', 1, 0]])
    }
    console.log(mode + ' offline swipes, cancellation, progress and persistence passed.')
  } finally {
    await browser('close')
    await app.close()
  }
}
