import { useEffect, useRef, useState } from 'react'
import type { Library } from '../shared'
import { finishSignOut, isLocal, locked, session } from './session'
import { api, ApiError } from './api'
import { forgetLibrary, savedLibrary, syncCopies, type Availability } from './offline'
import { forgetPositions, forgetSyncedPositions, syncProgress } from './progress'
import { shellReady } from './register'

export function useLibrary() {
  const [library, setLibrary] = useState<Library | null>()
  const [offline, setOffline] = useState(!navigator.onLine)
  const [copies, setCopies] = useState<Availability>({})
  const [error, setError] = useState('')
  const generation = useRef(0)
  const confirmed = useRef<Library | undefined>(undefined)

  function hide() {
    generation.current++
    confirmed.current = undefined
    setLibrary(null)
    setCopies({})
    setError('')
  }

  function clear() {
    if (!locked()) localStorage.setItem('session', 'locked')
    hide()
    if (session() === 'logout') forgetPositions()
    else forgetSyncedPositions()
    void forgetLibrary().catch(() => setError('Clear site data to remove downloads.'))
  }

  function signOut() {
    localStorage.setItem('session', 'logout')
    clear()
    void finishSignOut()
  }

  async function refresh() {
    if (isLocal()) {
      const local = await savedLibrary() ?? { articles: [], expiresAt: 0 }
      setLibrary(local)
      void downloadQueue(local, false, isLocal)
      setOffline(!navigator.onLine)
      return
    }
    if (locked()) {
      hide()
      void finishSignOut()
      return
    }
    const started = session()
    const run = ++generation.current
    const active = () => run === generation.current && session() === started
    setError('')
    let current: Library | undefined
    let online = navigator.onLine
    let failed = false
    try {
      if (online) {
        current = await api<Library>('library')
        if (active() && current.expiresAt > Date.now()) await syncProgress(current)
      }
    } catch (error) {
      if (!active()) return
      failed = error instanceof ApiError
      online = false
    }
    if (!online) current = confirmed.current ?? await savedLibrary().catch(() => undefined)
    if (!active()) return
    setOffline(!online && !failed)
    if (failed) setError('Could not refresh the library. Try again.')
    if (!current && !failed) return hide()
    if (current && current.expiresAt <= Date.now()) return clear()
    confirmed.current = current
    setLibrary(current)
    setCopies({})
    if (!current || import.meta.env.DEV) return
    void downloadQueue(current, online, active)
  }

  async function downloadQueue(current: Library, online: boolean, active: () => boolean) {
    const unavailable: Availability = Object.fromEntries(current.articles.map(a => [a.id, 'online']))
    try {
      const [ready, state] = await Promise.all([
        shellReady(),
        syncCopies(current, online, active, setCopies),
      ])
      if (!active()) return
      if (!ready) {
        setError('Connect and refresh to finish downloading the app.')
      } else if (online && state && Object.values(state).some(value => value !== 'complete')) {
        setError('Download incomplete. Check your connection and free space.')
      }
    } catch {
      if (!active()) return
      setCopies(unavailable)
      setError('Download incomplete. Check your connection and free space.')
    }
  }

  useEffect(() => {
    void refresh()
    function resume() {
      if (!document.hidden) void refresh()
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'session') hide()
    }
    function onShow(event: PageTransitionEvent) {
      if (event.persisted) resume()
    }
    window.addEventListener('pageshow', onShow)
    window.addEventListener('storage', onStorage)
    window.addEventListener('expired', clear)
    window.addEventListener('offline', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('expired', clear)
      window.removeEventListener('offline', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])

  useEffect(() => {
    if (!library || isLocal()) return
    const expiresAt = library.expiresAt
    let timeout: number
    function check() {
      window.clearTimeout(timeout)
      const left = expiresAt - Date.now()
      if (left <= 0) clear()
      else timeout = window.setTimeout(check, Math.min(left, 2_147_483_647))
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timeout)
      document.removeEventListener('visibilitychange', check)
    }
  }, [library])

  return { library, error, offline, copies, refresh, signOut }
}
