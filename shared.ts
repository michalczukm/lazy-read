export type Article = {
  id: string
  url: string
  title: string
  archived: boolean
  createdAt: number
  status: 'preparing' | 'ready' | 'failed'
  minutes: number | null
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
