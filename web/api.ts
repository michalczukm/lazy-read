export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function api<T = { ok: true }>(
  path: string,
  body?: object,
  keepalive = false,
): Promise<T> {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    keepalive,
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  const data = await response.json()
  if (!response.ok) throw new ApiError(data.error, response.status)
  return data as T
}

export function messageFor(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : 'Check your connection and try again.'
}
