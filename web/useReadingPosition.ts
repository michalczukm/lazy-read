import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { Article, Progress } from '../shared'
import { locked, session } from './session'
import { minutesFrom, readingBlocks } from '../content/text'
import { saveProgress } from './progress'

export function useReadingPosition(article: Article, start: Progress | undefined, hide: (hidden: boolean) => void) {
  const prose = useRef<HTMLDivElement>(null)
  const record = useEffectEvent((previous: Progress, paragraph: number, estimate: number | null) =>
    saveProgress(article, previous, paragraph, estimate))
  useLayoutEffect(() => {
    if (!start || !prose.current) return
    const root = prose.current
    const blocks = root.querySelectorAll(readingBlocks)
    let { paragraph } = start
    const opened = session()
    let recorded = start
    let timer: number
    let restored = -1

    function flush() {
      if (recorded.paragraph === paragraph || locked() || opened !== session()) return
      recorded = record(recorded, paragraph, minutesFrom(root, blocks[paragraph - 1]))
    }

    function restore() {
      const block = blocks[paragraph - 1]
      if (!block) return
      window.scrollBy(0, block.getBoundingClientRect().top - 80)
      restored = window.scrollY
    }

    function scroll() {
      if (window.scrollY === restored) return
      restored = -1
      hide(window.scrollY > 0)
      let low = 0
      let high = blocks.length
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (blocks[mid].getBoundingClientRect().top <= 80) low = mid + 1
        else high = mid
      }
      paragraph = low
      window.clearTimeout(timer)
      timer = window.setTimeout(flush, 400)
    }

    restore()
    const resize = new ResizeObserver(restore)
    resize.observe(prose.current)
    resize.observe(document.body)
    window.addEventListener('scroll', scroll)
    window.addEventListener('blur', flush)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      resize.disconnect()
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('blur', flush)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
      window.clearTimeout(timer)
      flush()
    }
  }, [start, hide])
  return prose
}
