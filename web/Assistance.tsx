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
          If a download is blocked or “Download images” still needs files, lazy-read sends the article URL
          to its server once per attempt. It includes query parameters and leaves out the # fragment.
          The helper keeps no text or images. Cloud syncs links separately.
        </small>
      </span>
    </label>
  )
}
