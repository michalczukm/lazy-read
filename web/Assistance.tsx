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
          If blocked, the server fetches the article URL once. For icons it gets only the site address.
          It keeps no content. Cloud syncs links separately.
        </small>
      </span>
    </label>
  )
}
