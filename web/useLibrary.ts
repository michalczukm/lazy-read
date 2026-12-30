import { useEffect, useRef, useState } from 'react'
import type { Library } from '../shared'
import { canSync, expired, finishSignOut, isLocal, locked, session } from './session'
import { account, ApiError } from './api'
import { clearIcons, forgetLibrary, savedLibrary, syncCopies, visibleArticles, type Availability, type DeviceLibrary } from './offline'
import { forgetPositions } from './progress'
import { organize, prepareNext, syncCloud } from './library'
import { shellReady } from './register'
import { detachTheme, syncTheme } from './theme'

export function useLibrary() {
  const [library, setLibrary] = useState<DeviceLibrary | null>()
  const [offline, setOffline] = useState(!navigator.onLine)
  const [paused, setPaused] = useState(expired)
  const [copies, setCopies] = useState<Availability>({})
  const [error, setError] = useState('')
  const generation = useRef(0)
  const reader = useRef(account()?.readerId)

  async function signOut() {
    try {
      const started = session()
      let cleared = await forgetLibrary()
      if (cleared === 'confirm') {
        if (!window.confirm('Sign out and remove downloads from this device? Cloud keeps the links. Back up your downloads first in case a page disappears.')) return
        if (started !== session()) return
        cleared = await forgetLibrary(true)
      }
      if (!cleared) {
        setError('You have unsynced changes. Sync before signing out to keep them.')
        return
      }
      detachTheme()
      forgetPositions()
      await refresh()
      await clearIcons().catch(() => setError('Signed out, but some site icons could not be cleared.'))
    } catch {
      setError('Could not clear this device. Try signing out again.')
    }
  }

  async function refresh() {
    const started = session()
    const currentReader = account()?.readerId
    if (reader.current && currentReader && reader.current !== currentReader) {
      setLibrary(undefined)
      setCopies({})
    }
    reader.current = currentReader
    const run = ++generation.current
    const active = () => run === generation.current && session() === started
    setError('')
    setPaused(expired())
    void finishSignOut()
    if (locked()) {
      setLibrary(null)
      setCopies({})
      return
    }

    try {
      const current = await savedLibrary() ?? { articles: [], expiresAt: 0, outbox: [] }
      if (!active()) return
      setLibrary(current)
      setOffline(!navigator.onLine)
      void downloadQueue(current, false, active)
      if (canSync()) void reconcile(active)
    } catch {
      if (active()) setError('Could not open this device’s library. Check your storage.')
    }
  }

  async function reconcile(active: () => boolean) {
    const syncing = () => active() && canSync()
    void syncTheme()
    try {
      const current = await syncCloud(syncing)
      if (!syncing() || !current) return
      localStorage.setItem('cloudUntil', String(current.expiresAt))
      setLibrary(current)
      void downloadQueue(current, true, syncing)
    } catch (error) {
      if (!active() || expired()) return
      setOffline(!(error instanceof ApiError))
      setError(current => current || 'Could not sync. Your changes are saved on this device.')
    }
  }

  async function downloadQueue(current: Library, online: boolean, active: () => boolean) {
    try {
      const [ready, state] = await Promise.all([
        import.meta.env.DEV || shellReady(),
        syncCopies(current, online, active, setCopies),
      ])
      if (!active()) return
      if (!ready) {
        setError('Connect and refresh to finish downloading the app.')
      } else if (online && state && Object.values(state).some(value => value.status !== 'complete')) {
        setError('Download incomplete. Check your connection and free space.')
      }
    } catch {
      if (active()) setError('Download incomplete. Check your connection and free space.')
    }
  }

  const first = library?.undo?.[0]
  useEffect(() => {
    if (!first) return
    const timer = window.setTimeout(() => {
      if (first.action === 'delete') {
        void organize({ action: 'expire', token: first.token }).then(refresh, () => {
          setError('Could not finish deleting the article. Refresh and try again.')
        })
      } else if (first.action === 'archive' || first.action === 'restore') {
        void refresh()
      } else {
        setLibrary(current => current?.undo?.[0]?.token === first.token ? { ...current, undo: current.undo.slice(1) } : current)
      }
    }, Math.max(0, first.until - Date.now()))
    return () => clearTimeout(timer)
  }, [first])

  useEffect(() => {
    if (!library || !visibleArticles(library).some(a => a.url && a.status === 'preparing') || !navigator.onLine) return
    let current = true
    let timer: number | undefined
    void prepareNext(() => current).then(result => {
      if (!current) return
      if (!result || !visibleArticles(result.updated).some(a => a.url && a.status === 'preparing')) return refresh()
      const { updated, ready } = result
      setLibrary(updated)
      if (ready) setCopies(copies => ({ ...copies, [ready.id]: ready.info }))
    }, error => {
      if (!current) return
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        setError('Could not save this article. Check your storage.')
      } else {
        setError(message => message || (error instanceof ApiError ? error.message : 'Download interrupted. Will retry when connected.'))
        timer = window.setTimeout(refresh, 60_000)
      }
    })
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [library])

  useEffect(() => {
    void refresh()
    function resume() {
      if (!document.hidden) void refresh()
    }
    function blocked() {
      setError('Close other lazy-read tabs to finish updating this device.')
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'session' || event.key === 'cloudUntil') void refresh()
    }
    function onShow(event: PageTransitionEvent) {
      if (event.persisted) resume()
    }
    window.addEventListener('libraryblocked', blocked)
    window.addEventListener('pageshow', onShow)
    window.addEventListener('storage', onStorage)
    window.addEventListener('expired', refresh)
    window.addEventListener('offline', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', resume)
    return () => {
      generation.current++
      window.removeEventListener('libraryblocked', blocked)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('expired', refresh)
      window.removeEventListener('offline', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])

  useEffect(() => {
    const until = Number(localStorage.getItem('cloudUntil'))
    if (!library || paused || !until) return
    let timeout: number
    function check() {
      window.clearTimeout(timeout)
      const left = until - Date.now()
      if (left <= 0) {
        localStorage.setItem('cloudUntil', '0')
        void refresh()
      } else timeout = window.setTimeout(check, Math.min(left, 2_147_483_647))
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timeout)
      document.removeEventListener('visibilitychange', check)
    }
  }, [library, paused])

  return { library, error, offline, paused, copies, refresh, signOut }
}
