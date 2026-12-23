import { z } from 'zod'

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

const darkThemes = ['dark', 'gruvbox', 'nord', 'solarized', 'dracula'] as const
export const themes = ['light', ...darkThemes] as const
export type Theme = typeof themes[number]

export const deviceTheme = z.strictObject({
  active: z.enum(themes),
  preferredDark: z.enum(darkThemes),
  version: z.int().nonnegative(),
  opId: z.uuid().optional(),
}).refine(pair => pair.active === 'light' || pair.active === pair.preferredDark)

export const themeChange = deviceTheme.required({ opId: true })
export type DeviceTheme = z.infer<typeof deviceTheme>
export type ThemeChange = z.infer<typeof themeChange>
