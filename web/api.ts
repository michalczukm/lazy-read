export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export function session() {
  return localStorage.getItem('session')
}

export type Account = { readerId: string, email: string }

export function account(value = session()): Account | undefined {
  if (!value?.startsWith('{')) return
  try {
    const { readerId, email } = JSON.parse(value)
    if (typeof readerId === 'string' && typeof email === 'string') return { readerId, email }
  } catch {
    return
  }
}

// A transfer preview belongs to this tab until the reader confirms the merge.
let preview: Account | undefined

export function previewAccount() {
  return preview
}

export function setPreviewAccount(value?: Account) {
  preview = value
}

export async function request(url: string, init?: RequestInit) {
  const started = session()
  const reader = account()?.readerId ?? (started === 'local' ? preview?.readerId : undefined)
  const headers = new Headers(init?.headers)
  const expected = url === '/api/logout' ? localStorage.getItem('pendingLogout') ?? reader : reader
  if (expected) headers.set('X-Reader', expected)
  const response = await fetch(url, { cache: 'no-store', ...init, headers })
  if (started !== session()) throw new DOMException('Session changed.', 'AbortError')
  if (response.status === 401 && url !== '/api/login' && url !== '/api/logout') {
    if (account()) {
      localStorage.setItem('cloudUntil', '0')
      window.dispatchEvent(new Event('expired'))
    }
    throw new ApiError('Sign in again.', 401)
  }
  return response
}

export async function api<T = { ok: true }>(
  path: string,
  body?: object,
  keepalive = false,
): Promise<T> {
  const response = await request('/api/' + path, {
    keepalive,
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  if (!response.ok) {
    const data = await response.json().catch(() => undefined)
    throw new ApiError(data?.error ?? 'Please try again.', response.status)
  }
  return response.json()
}

export function messageFor(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : 'Check your connection and try again.'
}
