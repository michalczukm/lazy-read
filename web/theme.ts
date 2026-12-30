import { useSyncExternalStore } from 'react'
import { deviceTheme, themeChange, type DeviceTheme, type Theme } from '../shared'
import { api } from './api'
import { canSync, isLocal, session } from './session'

const initial: DeviceTheme = { active: 'light', preferredDark: 'dark', version: 0 }
let unsaved: DeviceTheme | undefined
const fallback = sessionStorage.getItem('deviceTheme')
if (fallback) {
  sessionStorage.removeItem('deviceTheme')
  try {
    const theme = deviceTheme.parse(JSON.parse(fallback))
    if (!localStorage.getItem('readingTheme')) save({ active: theme.active, preferredDark: theme.preferredDark, version: 0 })
  } catch {}
}
const legacy = localStorage.getItem('appearance')
if (localStorage.getItem('readingTheme') === null && (legacy === 'dark' || legacy === 'light')) {
  save({ ...initial, active: legacy, opId: crypto.randomUUID() })
}

function stored(): DeviceTheme {
  if (unsaved) return unsaved
  const saved = localStorage.getItem('readingTheme')
  if (saved === null) return initial
  try {
    return deviceTheme.parse(JSON.parse(saved))
  } catch {
    return initial
  }
}

function save(choice: DeviceTheme) {
  try {
    localStorage.setItem('readingTheme', JSON.stringify(choice))
    unsaved = undefined
  } catch {
    // A stale pending write or a previous session’s version can overwrite Cloud on reload.
    const previous = stored()
    if (previous.opId || previous.version > choice.version) {
      localStorage.removeItem('appearance')
      localStorage.removeItem('readingTheme')
    }
    unsaved = choice
  }
  window.dispatchEvent(new Event('themechange'))
}

export function detachTheme() {
  const { active, preferredDark, version, opId } = stored()
  if (!version && !opId) return
  save({ active, preferredDark, version: 0, opId: isLocal() ? crypto.randomUUID() : undefined })
  // Hosted sign-in reloads the page even when local storage is full.
  if (unsaved && !isLocal()) {
    try { sessionStorage.setItem('deviceTheme', JSON.stringify({ active, preferredDark, version: 0 })) } catch {}
  }
}

function subscribe(update: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === 'readingTheme' || event.key === 'session' || event.key === null) {
      unsaved = undefined
      update()
    }
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('themechange', update)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('themechange', update)
  }
}

export function useTheme() {
  return useSyncExternalStore(subscribe, () => stored().active)
}

export function chooseTheme(theme: Theme | 'toggle') {
  const current = stored()
  if (theme === current.active && current.version > 0 && !current.opId) return
  const active = theme === 'toggle' ? (current.active === 'light' ? current.preferredDark : 'light') : theme
  const preferredDark = active === 'light' ? current.preferredDark : active
  save({ active, preferredDark, version: current.version, opId: current.opId ?? crypto.randomUUID() })
  void syncTheme()
}

export async function syncTheme() {
  const started = session()
  try {
    while (canSync() && session() === started) {
      const choice = stored()
      const reply = await api<unknown>('theme', choice.opId ? choice : undefined)
      if (!reply || !canSync() || session() !== started) return
      const { active, preferredDark, version, opId } = themeChange.parse(reply)
      const current = stored()
      if (version <= current.version) return
      if (current.opId !== opId || (current.active === active && current.preferredDark === preferredDark)) {
        save({ active, preferredDark, version })
        return
      }
      // Our previous write landed, but the reader switched again before its reply.
      save({ ...current, version, opId: crypto.randomUUID() })
    }
  } catch {
    // The next library sync retries the saved choice independently of article edits.
  }
}
