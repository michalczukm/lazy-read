import { account, api, ApiError, session } from './api'

export { session }

export function isLocal() {
  return session() === 'local'
}

export function chooseLocal() {
  localStorage.setItem('session', 'local')
}

export function locked() {
  return !session() || session() === 'locked' || session() === 'logout'
}

export function legacyCloud() {
  return !locked() && !isLocal() && !account()
}

export function expired() {
  const expiry = localStorage.getItem('cloudUntil')
  return legacyCloud() || (!!account() && Number(expiry) <= Date.now())
}

export function canSync() {
  return !locked() && !isLocal() && !expired() && navigator.onLine
}

let revoking: Promise<boolean> | undefined

export function finishSignOut() {
  if (!navigator.onLine || (session() !== 'logout' && !localStorage.getItem('pendingLogout'))) return
  revoking ??= api('logout', {}, true)
    .catch(error => {
      if (!(error instanceof ApiError && error.status === 401)) return false
      return true
    })
    .then(done => {
      if (!done) return false
      localStorage.removeItem('pendingLogout')
      if (session() === 'logout') localStorage.setItem('session', 'locked')
      return true
    })
    .finally(() => { revoking = undefined })
  return revoking
}

export async function signIn(transfer = false) {
  const started = session()
  if (isLocal() !== transfer || legacyCloud()) return
  if (!navigator.onLine) throw new ApiError('Connect to the internet to sign in.', 0)
  if (await finishSignOut() === false) throw new ApiError('Could not finish signing out. Try again.', 503)
  if (isLocal() !== transfer || legacyCloud() || (started !== 'logout' && started !== session())) return
  const current = session()
  const { url } = await api<{ url: string }>('login', { transfer, readerId: account()?.readerId })
  if (current !== session()) return
  if (location.hash.startsWith('#article=')) sessionStorage.setItem('returnArticle', location.hash)
  location.assign(url)
}
