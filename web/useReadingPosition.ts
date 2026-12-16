import { useLayoutEffect, useRef } from 'react'
import type { Progress } from '../shared'
import { locked, session } from './session'
import { saveProgress } from './progress'

export function useReadingPosition(id: string, start: Progress | undefined, hide: (hidden: boolean) => void) {
  const prose = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!start || !prose.current) return
    const blocks = prose.current.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,pre,figure,table,blockquote')
    let { version, paragraph } = start
    const opened = session()
    let sent = paragraph
    let writing = false
    let timer: number
    let restored = -1

    async function flush() {
      if (writing || sent === paragraph || locked() || opened !== session()) return
      writing = true
      const target = paragraph
      try {
        const saved = await saveProgress(id, { base: version, paragraph: target })
        sent = target
        if (saved.paragraph === target) version = saved.version
      } catch {
        return
      } finally {
        writing = false
      }
      if (target !== paragraph) void flush()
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
    window.addEventListener('scroll', scroll)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      resize.disconnect()
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
      window.clearTimeout(timer)
      void flush()
    }
  }, [start, id, hide])
  return prose
}
