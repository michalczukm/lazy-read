import assert from 'node:assert/strict'
import { browser, evaluate, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const click = name => browser('find', 'role', 'button', 'click', '--name', name)
const app = await serve()
try {
  await browser('open', app.url)
  await signIn(app.password)
  assert.ok(await evaluate('!!document.querySelector("button[aria-label=Settings]")'), 'Missing Settings')
  for (const width of [320, 390]) {
    await browser('set', 'viewport', String(width), width === 320 ? '568' : '844')
    assert.ok(await evaluate(`(() => {
      const header = document.querySelector("header")
      const signOut = [...header.querySelectorAll("button")].find(b => b.innerText.includes("Sign out"))
      const brand = header.firstElementChild.getBoundingClientRect()
      return document.documentElement.scrollWidth <= innerWidth &&
        signOut.offsetWidth > 0 && signOut.getBoundingClientRect().top < brand.bottom
    })()`))
    await click('Settings')
    await browser('wait', 'dialog[open]')
    await browser('wait', '--fn', 'document.querySelector("dialog").innerText.includes("Create key")')
    await click('Create key')
    await browser('wait', 'dialog textarea[readonly]')
    assert.ok(await evaluate(`(() => {
      const dialog = document.querySelector("dialog")
      const key = dialog.querySelector("textarea").value
      return key.length >= 32 && !JSON.stringify(localStorage).includes(key) &&
        dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().right <= innerWidth
    })()`))
    await browser('press', 'Escape')
    await click('Settings')
    await browser('wait', '--fn', 'document.querySelector("dialog").innerText.includes("Revoke key")')
    assert.equal(await browser('get', 'count', 'dialog textarea'), '0')
    await click('Revoke key')
    await browser('wait', '--fn', 'document.querySelector("dialog").innerText.includes("Create key")')
    await click('Close settings')
  }
  console.log('Shortcut key management passed at 320px and 390px.')
} finally {
  await browser('close')
  await app.close()
}
