import { useRef, useState, type ReactNode, type Touch } from 'react'
import { Bookmark, Trash2 } from 'lucide-react'

const threshold = 80

type RowProps = {
  id: string
  className: string
  add?: () => void
  requestDelete: () => void
  children: ReactNode
}

export function ArticleRow({ id, className, add, requestDelete, children }: RowProps) {
  const start = useRef<{ x: number, y: number }>(null)
  const moved = useRef(false)
  const [offset, setOffset] = useState(0)

  function cancel() {
    start.current = null
    setOffset(0)
  }

  function distance(touch: Touch) {
    if (!start.current) return 0
    const x = touch.clientX - start.current.x
    const y = touch.clientY - start.current.y
    if (Math.hypot(x, y) < 8) return 0
    moved.current = true
    if (Math.abs(x) < Math.abs(y) * 1.5) {
      cancel()
      return 0
    }
    return Math.max(-100, Math.min(x, add ? 100 : 0))
  }

  const ready = Math.abs(offset) >= threshold
  return (
    <li data-id={id} className={className}
      onPointerDown={() => { moved.current = false }}
      onTouchStart={event => {
        if (event.touches.length !== 1 || (event.target as Element).closest('button:not(.article-link)')) {
          return cancel()
        }
        const { clientX, clientY } = event.touches[0]
        start.current = { x: clientX, y: clientY }
      }}
      onTouchMove={event => {
        if (event.touches.length !== 1) return cancel()
        setOffset(distance(event.touches[0]))
      }}
      onTouchCancel={cancel}
      onTouchEnd={event => {
        if (event.touches.length) return cancel()
        const x = distance(event.changedTouches[0])
        cancel()
        if (x >= threshold) add?.()
        if (x <= -threshold) requestDelete()
      }}
      onClickCapture={event => {
        if (moved.current && event.detail) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}>
      {offset !== 0 && (
        <span aria-hidden="true" className={offset > 0 ? 'swipe-add' : 'swipe-delete'}
          data-ready={ready} style={{ width: Math.abs(offset) }}>
          {offset > 0 ? <Bookmark /> : <Trash2 />}
          {ready && (offset > 0 ? 'Up next' : 'Delete')}
        </span>
      )}
      <div className="article-row" style={{ translate: offset ? offset + 'px' : undefined }}>{children}</div>
    </li>
  )
}
