import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { authorize, resource } from './oauth.mjs'

export async function connect(t, app, identity, origin, approval) {
  const { access_token } = await authorize(app, identity, approval)
  const headers = { authorization: `Bearer ${access_token}` }
  if (origin) headers.origin = origin
  const client = new Client({ name: 'reader-test', version: '1' })
  t.after(() => client.close())
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers },
    fetch: app.request,
  }))
  return client
}
