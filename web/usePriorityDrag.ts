import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import type { Article } from '../shared'
import { messageFor } from './api'
import { organize } from './library'

type Target = { action: 'move', before: string | null } | { action: 'unpin', before?: never }
type Drag = { id: string, target?: Target }

function destination(id: string, x: number, y: number): Target | undefined {
  const upNext = document.getElementById('up-next')?.parentElement
  const recent = document.getElementById('recent')?.parentElement
  if (!upNext || !recent) return
  const { top, left, right } = upNext.getBoundingClientRect()
  if (x < left || x > right || y < top) return
  const saved = recent.getBoundingClientRect()
  if (y >= saved.top) return y <= saved.bottom ? { action: 'unpin' } : undefined
  for (const row of upNext.querySelectorAll('li')) {
    if (!row.dataset.id || row.dataset.id === id) continue
    const box = row.getBoundingClientRect()
    if (y < box.top + box.height / 2) return { action: 'move', before: row.dataset.id }
  }
  return { action: 'move', before: null }
}

export function usePriorityDrag(refresh: () => Promise<void>) {
  const [drag, setDrag] = useState<Drag>()
  const [error, setError] = useState('')
  const moved = useRef(false)
  const point = useRef({ x: 0, y: 0 })

  useEffect(() => {
    if (!drag) return
    const { id } = drag
    function cancel(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        moved.current = true
        setDrag(undefined)
      }
    }
    let frame: number
    function locate() {
      const { x, y } = point.current
      if (moved.current) {
        const speed = y < 60 ? y - 60 : Math.max(0, y - innerHeight + 60)
        if (speed) window.scrollBy(0, speed / 4)
        const target = destination(id, x, y)
        setDrag(current => {
          if (!current || (current.target?.action === target?.action && current.target?.before === target?.before)) return current
          return { id, target }
        })
      }
      frame = requestAnimationFrame(locate)
    }
    frame = requestAnimationFrame(locate)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('keydown', cancel)
      cancelAnimationFrame(frame)
    }
  }, [drag?.id])

  async function drop(article: Article, event: PointerEvent<HTMLButtonElement>) {
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    setDrag(undefined)
    if (!moved.current) return
    const target = destination(article.id, event.clientX, event.clientY)
    if (!target || (target.action === 'unpin' && article.upNext === null)) return
    await move(article.id, target)
  }

  async function move(id: string, target: Target | { action: 'pin' }) {
    setError('')
    try {
      await organize({ id, ...target })
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    }
  }

  function grip(article: Article, actions: () => void) {
    return {
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (event.button !== 0 || !event.isPrimary || drag) return
        setError('')
        moved.current = false
        event.currentTarget.setPointerCapture(event.pointerId)
        point.current = { x: event.clientX, y: event.clientY }
        setDrag({ id: article.id })
      },
      onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const { x, y } = point.current
        if (!moved.current && Math.hypot(event.clientX - x, event.clientY - y) < 5) return
        moved.current = true
        point.current = { x: event.clientX, y: event.clientY }
      },
      onLostPointerCapture() { setDrag(undefined) },
      onPointerUp(event: PointerEvent<HTMLButtonElement>) { void drop(article, event) },
      onClick(event: MouseEvent) { if (!event.detail || !moved.current) actions() },
    }
  }
  return { drag, error, grip, move }
}
