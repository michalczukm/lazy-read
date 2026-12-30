import { account, api, ApiError, messageFor, session, setPreviewAccount, type Account } from './api'
import { cloudSession, updateLibrary } from './offline'
import { isLocal, legacyCloud, locked } from './session'

export async function finishLogin() {
  const result = location.hash
  if (!['#signed-in', '#transfer', '#wrong-account', '#auth-error'].includes(result)) return
  const article = sessionStorage.getItem('returnArticle')
  sessionStorage.removeItem('returnArticle')
  history.replaceState(null, '', article?.startsWith('#article=') ? article : '/')
  const mismatch = 'This library belongs to another account. Sign in with the account you used here.'
  if (result === '#wrong-account') return mismatch
  if (result === '#auth-error') return 'Sign-in failed. Try again or check your invitation.'
  const started = session()
  if (legacyCloud() || isLocal() !== (result === '#transfer')) return
  try {
    const reader = await api<Account & { expiresAt: number }>('session')
    if (started !== session()) return
    if (isLocal()) {
      setPreviewAccount(reader)
      return
    }
    await updateLibrary(library => {
      if (started !== session() || (locked() ? library.articles.length || library.outbox.length :
        account()?.readerId !== reader.readerId)) throw new ApiError(mismatch, 401)
      library.expiresAt = reader.expiresAt
    }, cloudSession(reader))
  } catch (error) {
    return messageFor(error)
  }
}
