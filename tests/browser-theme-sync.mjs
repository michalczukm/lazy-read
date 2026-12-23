import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, click, evaluate, seedLegacyNote, see, selectedTheme, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const app = await serve()
const laptop = await login(app)
const themeResponse = () => browser('wait', '--fn',
  `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/theme'))`)

async function fillThemeStorage() {
  await evaluate(`(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'readingTheme') throw new DOMException('Device full', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })()`)
}

async function synced(version, active, preferredDark = active) {
  let theme
  for (let i = 0; i < 50; i++) {
    theme = await laptop.theme()
    if (theme?.version >= version) break
    await delay(50)
  }
  assert.equal(theme?.version, version)
  assert.equal(theme.active, active)
  assert.equal(theme.preferredDark, preferredDark)
}

try {
  await browser('open', app.url)
  await signIn(app.password)
  await themeResponse()
  assert.equal(await laptop.theme(), null)
  await click('Settings')
  await click('Light')
  await synced(1, 'light', 'dark')
  await evaluate('performance.clearResourceTimings()')
  await click('Light')
  await click('Sync now')
  await themeResponse()
  await synced(1, 'light', 'dark')
  await browser('set', 'offline', 'on')
  await click('Nord')
  await selectedTheme('Nord')
  await synced(1, 'light', 'dark')
  await browser('set', 'offline', 'off')
  await synced(2, 'nord')

  await browser('set', 'offline', 'on')
  await click('Gruvbox Dark')
  await laptop.post('/api/theme', { active: 'light', preferredDark: 'dracula', version: 2, opId: crypto.randomUUID() })
  await browser('set', 'offline', 'off')
  await selectedTheme('Light')
  await synced(3, 'light', 'dracula')
  await click('Close settings')
  await click('Dark mode')
  await synced(4, 'dracula')
  await click('Settings')
  await evaluate(`(() => {
    const send = window.fetch
    let first = true
    window.fetch = async (...args) => {
      if (args[0] !== '/api/theme') return send(...args)
      if (!first) throw new Error('Offline')
      first = false
      const response = await send(...args)
      await new Promise(resolve => window.release = resolve)
      return response
    }
  })()`)
  await click('Solarized Dark')
  await synced(5, 'solarized')
  await click('Light')
  await browser('wait', '--fn', '!!window.release')
  await evaluate('window.release()')
  await selectedTheme('Light')
  await browser('reload')
  await synced(6, 'light', 'solarized')
  await browser('wait', 'input[type=url]')
  await browser('cookies', 'clear')
  await click('Dark mode')
  await see('Sync paused')
  await click('Settings')
  await click('Nord')
  await click('Close settings')
  await click('Sign in again')
  await signIn(app.password)
  await synced(7, 'nord')
  await browser('network', 'route', '**/api/theme', '--abort')
  await click('Dark mode')
  await seedLegacyNote('Article sync still works')
  await browser('wait', '--fn', `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/import'))`)
  assert.equal((await laptop.library()).articles[0].title, 'Article sync still works')
  await synced(7, 'nord')
  await browser('network', 'unroute')
  await click('Settings')
  await click('Sync now')
  await synced(8, 'light', 'nord')
  await click('Close settings')
  await browser('set', 'offline', 'on')
  await seedLegacyNote('Waiting for upload')
  await click('Dark mode')
  await browser('network', 'route', '**/api/import', '--abort')
  await browser('set', 'offline', 'off')
  await see('Could not sync')
  await synced(9, 'nord')
  await browser('network', 'unroute')

  await browser('set', 'offline', 'on')
  await click('Settings')
  await click('Gruvbox Dark')
  await fillThemeStorage()
  await click('Dracula')
  await browser('set', 'offline', 'off')
  await synced(10, 'dracula')
  await browser('reload')
  await themeResponse()
  await click('Settings')
  await selectedTheme('Dracula')
  await synced(10, 'dracula')
  console.log('Offline choices, competing themes, delayed responses and paused sync passed.')
} finally {
  await browser('close')
  await app.close()
}

const fresh = await serve()
try {
  const owner = await login(fresh)
  await browser('open', fresh.url)
  await browser('wait', '[aria-label=Cloud]')
  await evaluate("localStorage.setItem('appearance', 'unknown')")
  await browser('reload')
  await signIn(fresh.password)
  await themeResponse()
  assert.equal(await owner.theme(), null)
  await browser('set', 'offline', 'on')
  await click('Dark mode')
  await fillThemeStorage()
  await click('Sign out')
  await browser('wait', 'input[type=password]')
  await evaluate('performance.clearResourceTimings()')
  await browser('set', 'offline', 'off')
  await signIn(fresh.password)
  await themeResponse()
  await click('Settings')
  await selectedTheme('Dark')
  assert.equal(await owner.theme(), null, 'Signing out discards the previous session’s pending upload')
} finally {
  await browser('close')
  await fresh.close()
}

for (const active of ['dark', 'light']) {
  const legacy = await serve()
  try {
    const owner = await login(legacy)
    await browser('open', legacy.url)
    await browser('wait', '[aria-label=Cloud]')
    await evaluate(`localStorage.setItem('appearance', '${active}')`)
    await browser('reload')
    await browser('wait', '[aria-label=Cloud]')
    assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'), active)
    await signIn(legacy.password)
    await themeResponse()
    assert.equal((await owner.theme()).active, active)
  } finally {
    await browser('close')
    await legacy.close()
  }
}
