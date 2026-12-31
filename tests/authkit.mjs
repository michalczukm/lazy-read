import { generateKeyPairSync, sign } from 'node:crypto'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const clientId = 'client_test'
const issuer = 'https://api.workos.com/user_management/' + clientId
const jwks = 'https://api.workos.com/sso/jwks/' + clientId

function token(claims) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const payload = part({ alg: 'RS256', kid: 'test' }) + '.' + part(claims)
  return payload + '.' + sign('sha256', Buffer.from(payload), privateKey).toString('base64url')
}

export function authkit() {
  const sessions = new Map()
  const auth = {
    user: 'alice',
    calls: [],
    async handle(request, offset) {
      auth.calls.push(new URL(request.url).pathname)
      if (request.url === issuer + '/.well-known/openid-configuration') {
        return Response.json({ issuer, jwks_uri: jwks })
      }
      if (request.url === jwks) {
        return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256' }] })
      }
      const body = await request.json()
      if (request.url === 'https://api.workos.com/user_management/sessions/revoke') {
        sessions.delete(body.session_id)
        return new Response(null, { status: 204 })
      }
      if (request.url !== 'https://api.workos.com/user_management/authenticate' ||
        body.client_id !== clientId || body.client_secret !== 'test-secret') return new Response(null, { status: 400 })
      const now = Math.floor((Date.now() + offset) / 1000)
      let sid = body.refresh_token
      if (body.grant_type === 'authorization_code' && body.code_verifier) {
        sid = 'session_' + crypto.randomUUID()
        sessions.set(sid, { name: body.code === 'browser' ? auth.user : body.code, auth_time: now })
      }
      if (!sessions.has(sid) || auth.expired) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      if (auth.unavailable) return new Response(null, { status: 503 })
      const { name, auth_time } = sessions.get(sid)
      const user = { id: 'user_' + name, email: name + '@example.com', email_verified: !auth.unverified }
      const access_token = token({
        iss: issuer, sub: user.id, sid, client_id: clientId, iat: now, exp: now + 300, auth_time, ...auth.claims,
      })
      return Response.json({ user, access_token, refresh_token: sid, token_type: 'bearer' })
    },
  }
  return auth
}
