import { useState } from 'react'

/** Numeric input that commits on blur/Enter, so undo history gets one entry per edit. */
export function NumberField(props: {
  value: number | null
  onCommit: (v: number | null) => void
  step?: number
  min?: number
  placeholder?: string
  allowEmpty?: boolean
  label?: string
}) {
  const { value, onCommit, allowEmpty, label, ...rest } = props
  const [text, setText] = useState(value === null ? '' : String(value))
  const [prev, setPrev] = useState(value)
  if (value !== prev) {
    setPrev(value)
    setText(value === null ? '' : String(value))
  }

  function commit() {
    if (text.trim() === '' && allowEmpty) {
      if (value !== null) onCommit(null)
      return
    }
    const v = Number(text)
    if (text.trim() !== '' && Number.isFinite(v)) {
      if (v !== value) onCommit(v)
    } else setText(value === null ? '' : String(value))
  }

  return (
    <input
      className="field num"
      type="number"
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        e.stopPropagation()
      }}
      {...rest}
    />
  )
}
