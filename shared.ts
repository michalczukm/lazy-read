export type Progress = { version: number, paragraph: number }

export type Article = {
  id: string
  url: string
  title: string
  archived: boolean
  upNext: number | null
  progress: Progress
  createdAt: number
  contentVersion?: number
  linkOnly?: boolean
  captureId?: string
  status: 'preparing' | 'ready' | 'failed'
  minutes: number | null
  remainingMinutes?: number | null
}

export type Edit = {
  action: 'archive' | 'restore' | 'delete' | 'move' | 'pin' | 'unpin'
  id: string
  before?: string | null
  confirmed?: boolean
  archived?: boolean
}

export type Library = {
  articles: Article[]
  expiresAt: number
}

export type Reading = {
  html: string
  images: string[]
  language: string
  byline: string
  frameBlocked: boolean
}
