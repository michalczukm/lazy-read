import { Check } from 'lucide-react'
import { themes } from '../shared'
import { chooseTheme, useTheme } from './theme'
import './theme.css'

const names = {
  light: 'Light', dark: 'Dark', gruvbox: 'Gruvbox Dark',
  nord: 'Nord', solarized: 'Solarized Dark', dracula: 'Dracula',
}

export function ThemePicker() {
  const active = useTheme()
  return (
    <section className="theme-picker" aria-label="Theme">
      <strong>Theme</strong>
      <div>
        {themes.map(theme => (
          <button key={theme} type="button" className="lazy-button"
            aria-pressed={active === theme} onClick={() => chooseTheme(theme)}>
            <span className="theme-sample" data-palette={theme} aria-hidden="true">
              Aa
              {active === theme && <Check size={16} />}
            </span>
            {names[theme]}
          </button>
        ))}
      </div>
    </section>
  )
}
