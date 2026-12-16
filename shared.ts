export type Article = {
  id: string
  url: string
  title: string
  archived: boolean
  createdAt: number
}

export type Library = {
  articles: Article[]
  expiresAt: number
}
