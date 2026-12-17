import { api, ApiError, session } from './api'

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

let revoking: Promise<void> | undefined

export function finishSignOut() {
  if (session() !== 'logout' || !navigator.onLine) return
  revoking ??= api('logout', {}, true)
    .catch(error => {
      if (!(error instanceof ApiError && error.status === 401)) return false
      return true
    })
    .then(done => {
      if (done && session() === 'logout') localStorage.setItem('session', 'locked')
    })
    .finally(() => { revoking = undefined })
  return revoking
}

export async function signIn(password: FormDataEntryValue | null) {
  await finishSignOut()
  await api('login', { password })
  localStorage.setItem('session', crypto.randomUUID())
}
