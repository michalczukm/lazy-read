import { useState, type ReactNode } from 'react'
import { pointerIntersection } from '@dnd-kit/collision'
import { Accessibility, PointerActivationConstraints } from '@dnd-kit/dom'
import { DragDropProvider, DragOverlay, PointerSensor, useDroppable } from '@dnd-kit/react'
import { isSortable } from '@dnd-kit/react/sortable'
import { ArrowUpDown, Bookmark, Check, Clock3, GripVertical } from 'lucide-react'
import type { Article, Edit } from '../shared'
import { articleName } from './ArticleActions'

const pointer = PointerSensor.configure({
  preventActivation: event => !(event.target as Element).closest('.article-link'),
  activationConstraints: event => event.pointerType === 'touch'
    ? [new PointerActivationConstraints.Delay({ value: 320, tolerance: 6 })]
    : [new PointerActivationConstraints.Distance({ value: 6 })],
})

type InboxProps = {
  articles: Article[]
  list: (rows: Article[], reorder?: boolean, gap?: number) => ReactNode
  change: (edit: Edit) => Promise<void>
}

export function DropGap({ height }: { height: number }) {
  const { ref } = useDroppable({ id: 'gap', collisionDetector: pointerIntersection })
  return <li ref={ref} className="drop-gap" style={{ height }} aria-hidden="true" />
}

function Destination({ id, active, children }: { id: string, active: boolean, children: ReactNode }) {
  const { ref, isDropTarget } = useDroppable({ id, collisionDetector: pointerIntersection, collisionPriority: -1 })
  return <section ref={ref} aria-labelledby={id} data-over={active && isDropTarget}>{children}</section>
}

export function Inbox({ articles, list, change }: InboxProps) {
  const priorities = articles.filter(article => article.upNext !== null)
    .sort((a, b) => a.upNext! - b.upNext!)
  const recent = articles.filter(article => article.upNext === null)
  const [reordering, setReordering] = useState(false)
  const [drag, setDrag] = useState<{ id: string, index: number, height: number }>()
  const source = drag && articles.find(article => article.id === drag.id)
  const from = source ? priorities.indexOf(source) : -1
  const order = priorities.slice()
  if (source && drag && drag.index >= 0) {
    if (from >= 0) order.splice(from, 1)
    order.splice(drag.index, 0, source)
  }
  const canReorder = priorities.length > 1

  return (
    // The title opens Reader with Space or Enter. Menus and Reorder provide the keyboard alternatives.
    <DragDropProvider sensors={[pointer]} plugins={defaults => defaults.filter(plugin => plugin !== Accessibility)}
      onBeforeDragStart={({ operation: { source } }) => {
        if (!source?.element) return
        setDrag({
          id: String(source.id),
          index: priorities.findIndex(a => a.id === source.id),
          height: source.element.getBoundingClientRect().height,
        })
      }}
      onCollision={({ collisions }, manager) => {
        const id = collisions[0]?.id
        if (!drag || id === 'gap' || id === drag.id) return
        const target = manager.registry.droppables.get(id)
        let index = id === 'up-next' ? 0 : from
        if (target?.shape && isSortable(target)) {
          index = target.index
          if (drag.index >= 0 && drag.index < target.index) index--
          if (manager.dragOperation.position.current.y > target.shape.center.y) index++
        }
        if (index !== drag.index) setDrag({ ...drag, index })
      }}
      onDragEnd={async ({ canceled, operation: { target }, nativeEvent, suspend }) => {
        if (canceled || !target || !source || !drag) return setDrag(undefined)
        // Pointer-up can arrive before dnd kit processes the final frame of movement.
        if (nativeEvent instanceof PointerEvent && !target.element?.closest('section')?.contains(
          document.elementFromPoint(nativeEvent.clientX, nativeEvent.clientY)
        )) return setDrag(undefined)
        const { id } = source
        const drop = suspend()
        try {
          if (target.id === 'recent') {
            if (from >= 0) await change({ action: 'unpin', id })
          } else if (drag.index >= 0 && drag.index !== from) {
            await change({ action: 'move', id, before: order[drag.index + 1]?.id ?? null })
          }
        } finally {
          setDrag(undefined)
          drop.resume()
        }
      }}>
      <div className="inbox">
        {(priorities.length > 0 || source) && (
          <Destination id="up-next" active={!priorities.length}>
            <div className="priority-heading">
              <h2 className="list-heading" id="up-next"><Bookmark aria-hidden="true" /> Up next</h2>
              {!priorities.length && <span className="lazy-note">Drop here</span>}
              {canReorder && (
                <button className="lazy-button reorder" aria-pressed={reordering} onClick={() => setReordering(!reordering)}>
                  {reordering ? <Check aria-hidden="true" size={16} /> : <ArrowUpDown aria-hidden="true" size={16} />}
                  {reordering ? 'Done' : 'Reorder'}
                </button>
              )}
            </div>
            {list(order, reordering && canReorder, drag?.height)}
          </Destination>
        )}
        {(recent.length > 0 || source) && (
          <Destination id="recent" active={from >= 0}>
            <div className="priority-heading">
              <h2 className="list-heading" id="recent"><Clock3 aria-hidden="true" /> Recently saved</h2>
              {from >= 0 && <span className="lazy-note">Newest first</span>}
            </div>
            {list(recent)}
          </Destination>
        )}
        <DragOverlay dropAnimation={null}>
          {source && <div className="drag-title" aria-hidden="true"><GripVertical size={18} /><strong>{articleName(source)}</strong></div>}
        </DragOverlay>
      </div>
    </DragDropProvider>
  )
}
