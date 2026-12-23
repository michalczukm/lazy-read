import { favicon } from '../content/images'
import { direct } from './direct'

self.onmessage = async ({ data }) => {
  const icon = await favicon(data + '/favicon.ico', direct).catch(error => error instanceof TypeError ? 'blocked' : null)
  self.postMessage(icon)
}
