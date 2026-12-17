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

export async function request(url: string, init?: RequestInit) {
  const started = session()
  const response = await fetch(url, { cache: 'no-store', ...init })
  if (started !== session()) throw new DOMException('Session changed.', 'AbortError')
  if (response.status === 401 && url !== '/api/login' && url !== '/api/logout') {
    localStorage.setItem('cloudUntil', '0')
    window.dispatchEvent(new Event('expired'))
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
