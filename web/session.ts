import { api, ApiError, session } from './api'

export { session }

export function isLocal() {
  return session() === 'local'
}

export function chooseLocal() {
  if (session() === 'logout') localStorage.setItem('pendingLogout', 'yes')
  localStorage.setItem('session', 'local')
}

export function locked() {
  return !session() || session() === 'locked' || session() === 'logout'
}

export function expired() {
  const expiry = localStorage.getItem('cloudUntil')
  return !locked() && !isLocal() && expiry !== null && Number(expiry) <= Date.now()
}

export function canSync() {
  return !locked() && !isLocal() && !expired() && navigator.onLine
}

let revoking: Promise<void> | undefined

export function finishSignOut() {
  if (!navigator.onLine || (session() !== 'logout' && !localStorage.getItem('pendingLogout'))) return
  revoking ??= api('logout', {}, true)
    .catch(error => {
      if (!(error instanceof ApiError && error.status === 401)) return false
      return true
    })
    .then(done => {
      if (!done) return
      localStorage.removeItem('pendingLogout')
      if (session() === 'logout') localStorage.setItem('session', 'locked')
    })
    .finally(() => { revoking = undefined })
  return revoking
}

export async function signIn(password: FormDataEntryValue | null) {
  await finishSignOut()
  if (isLocal()) return
  const started = session()
  await api('login', { password })
  if (started !== session()) return
  localStorage.removeItem('cloudUntil')
  localStorage.setItem('session', crypto.randomUUID())
}
