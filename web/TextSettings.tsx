import { Minus, Plus } from 'lucide-react'

export function TextSetting({ label, value, min, max, change }: {
  label: string
  value: number
  min: number
  max: number
  change: (value: number) => void
}) {
  return (
    <div className="text-setting">
      <span>{label}</span>
      <button className="lazy-button lazy-button--icon" aria-label={'Decrease ' + label.toLowerCase()}
        disabled={value <= min} onClick={() => change(value - 10)}>
        <Minus aria-hidden="true" />
      </button>
      <output>{value}%</output>
      <button className="lazy-button lazy-button--icon" aria-label={'Increase ' + label.toLowerCase()}
        disabled={value >= max} onClick={() => change(value + 10)}>
        <Plus aria-hidden="true" />
      </button>
    </div>
  )
}
