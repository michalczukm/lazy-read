import type { Progress } from '../shared'
import { api } from './api'

export function saveProgress(id: string, update: { base: number, paragraph: number }) {
  return api<Progress>('articles/' + id + '/progress', update, true)
}
