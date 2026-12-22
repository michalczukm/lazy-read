import { useState } from 'react'
import { assistanceEnabled } from './import'

export function Assistance() {
  const [enabled, setEnabled] = useState(assistanceEnabled)
  return (
    <label className="assistance">
      <input type="checkbox" checked={enabled} aria-label="Assisted import" aria-describedby="assistance-note"
        onChange={event => {
          const checked = event.target.checked
          localStorage.setItem('assistedImport', checked ? 'on' : 'off')
          setEnabled(checked)
        }} />
      <span>Assisted import
        <small id="assistance-note">
          If an article or image is blocked, lazy-read sends the URL to its server once to fetch the article.
          The helper keeps no text or images. Cloud syncs links separately.
        </small>
      </span>
    </label>
  )
}
