import { useEffect, useRef, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { X } from 'lucide-react'
import mark from '../../assets/branding/mark.svg'
import dark from '../../assets/branding/mark-dark.svg'
export function Mark() {
  return (
    <span className="brand">
      <img className="night" src={mark} alt="Nota" />
      <img className="day" src={dark} alt="Nota" />
    </span>
  )
}
export function Tool({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      className={'tool ' + className}
      title={label}
      aria-label={label}
      {...rest}
    >
      {children}
    </button>
  )
}
export function Modal({
  title,
  children,
  close,
  className = '',
}: {
  title: string
  children: ReactNode
  close?: () => void
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close?.()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const r = e.currentTarget.getBoundingClientRect()
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close?.()
        }
      }}
    >
      <header>
        <h2>{title}</h2>
        {close && (
          <Tool label="Закрыть" onClick={close}>
            <X />
          </Tool>
        )}
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  )
}
export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{name}</span>
      {children}
    </label>
  )
}
export function Range({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  label,
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (n: number) => void
  label: string
}) {
  return (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(e.target.valueAsNumber)}
    />
  )
}
export function Num({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  label,
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (n: number) => void
  label: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.value = String(value)
  }, [value])
  return (
    <input
      ref={ref}
      type="number"
      aria-label={label}
      title={label}
      min={min}
      max={max}
      step={step}
      defaultValue={value}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = String(value)
          e.currentTarget.blur()
        }
      }}
      onBlur={(e) => {
        const n = e.target.valueAsNumber
        if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, Math.round(n / step) * step)))
        e.target.value = String(value)
      }}
    />
  )
}
