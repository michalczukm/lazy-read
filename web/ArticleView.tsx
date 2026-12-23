import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import './article-view.css'

export function ArticleView({ url, frameBlocked, offline, backButton }: {
  url: string, frameBlocked: boolean, offline: boolean, backButton: ReactNode
}) {
  const [original, setOriginal] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const { hostname: domain, origin } = new URL(url)
  const direct = frameBlocked || origin === location.origin

  useLayoutEffect(() => {
    if (!original) return
    if (direct && !offline) dialog.current?.close()
    else dialog.current?.showModal()
  }, [original, direct, offline])

  return (
    <>
      <div className="view-switch" role="group" aria-label="Article view">
        <span aria-current="true">Reader</span>
        {direct && !offline ? (
          <a href={url} target="_blank" rel="noopener noreferrer" title="Open in browser">
            Original <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        ) : (
          <button aria-haspopup="dialog" onClick={() => setOriginal(true)}>Original</button>
        )}
      </div>
      {original && (
        <dialog ref={dialog} className="publisher" aria-label={'Original from ' + domain}
          onClose={() => setOriginal(false)}>
          <header>
            <div className="source">
              {backButton}
              <span className="domain">{domain}</span>
            </div>
            <div className="view-switch" role="group" aria-label="Article view">
              <button onClick={() => dialog.current?.close()}>Reader</button>
              <span aria-current="true">Original</span>
            </div>
            {!offline && (
              <a className="lazy-button lazy-button--text" href={url} target="_blank" rel="noopener noreferrer">
                <span>Open in browser</span> <ArrowUpRight size={18} aria-hidden="true" />
              </a>
            )}
          </header>
          {offline ? (
            <p role="status">Original needs an internet connection.</p>
          ) : !direct && (
            <iframe title={'Original from ' + domain} sandbox="" referrerPolicy="no-referrer" src={url} />
          )}
        </dialog>
      )}
    </>
  )
}
