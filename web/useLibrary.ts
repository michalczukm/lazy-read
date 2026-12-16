import { useEffect, useRef, useState } from 'react'
import type { Library } from '../shared'
import { api, ApiError, messageFor } from './api'
import { forgetLibrary, savedLibrary, syncCopies, type Availability } from './offline'
import { forgetPositions, syncProgress } from './progress'
import { shellReady } from './register'

export function useLibrary() {
  const [library, setLibrary] = useState<Library | null>()
  const [offline, setOffline] = useState(!navigator.onLine)
  const [copies, setCopies] = useState<Availability>({})
  const [error, setError] = useState('')
  const generation = useRef(0)

  function clear() {
    generation.current++
    setLibrary(null)
    setCopies({})
    setError('')
  }

  async function refresh() {
    const run = ++generation.current
    const active = () => run === generation.current
    setError('')
    let current: Library | undefined
    let online = navigator.onLine
    try {
      if (online) {
        current = await api<Library>('library')
        if (active() && current.expiresAt > Date.now()) await syncProgress(current)
      }
    } catch (error) {
      if (!active()) return
      if (error instanceof ApiError && error.status === 401) return clear()
      online = false
    }
    if (!online) current = await savedLibrary().catch(() => undefined)
    if (!active()) return
    setOffline(!online)
    if (!current || current.expiresAt <= Date.now()) return clear()
    setLibrary(current)
    setCopies({})
    if (import.meta.env.DEV) return
    try {
      const [ready, state] = await Promise.all([
        shellReady(),
        syncCopies(current, online, active, setCopies),
      ])
      if (!active()) return
      if (!ready) {
        setCopies({})
        setError('Connect and refresh to finish downloading the app.')
      } else if (online && state && Object.values(state).includes('Text only')) {
        setError('Some images did not download.')
      }
    } catch (error) {
      if (!active()) return
      if (error instanceof ApiError && error.status === 401) clear()
      else setError('Download incomplete. Check your connection and free space.')
    }
  }

  async function signOut() {
    try {
      await api('logout', {})
      clear()
      localStorage.setItem('signedOut', String(Date.now()))
      forgetPositions()
      await forgetLibrary()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) clear()
      else setError('Could not sign out. ' + messageFor(error))
    }
  }

  useEffect(() => {
    void refresh()
    function resume() {
      if (!document.hidden) void refresh()
    }
    window.addEventListener('expired', clear)
    window.addEventListener('offline', refresh)
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('expired', clear)
      window.removeEventListener('offline', refresh)
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])

  useEffect(() => {
    if (!library) return
    const expiresAt = library.expiresAt
    let timeout: number
    function check() {
      window.clearTimeout(timeout)
      const left = expiresAt - Date.now()
      if (left <= 0) clear()
      else timeout = window.setTimeout(check, Math.min(left, 2_147_483_647))
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'signedOut') clear()
    }
    check()
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', check)
    }
  }, [library])

  return { library, error, offline, copies, refresh, signOut, clear }
}
