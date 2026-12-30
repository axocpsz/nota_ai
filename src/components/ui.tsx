import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import { CircleQuestionMark, X } from 'lucide-react'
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
type FieldProps = { name: string; children: ReactNode; help?: string; helpLabel?: string }
type ControlProps = { id?: string; 'aria-describedby'?: string }

export function Field({ name, children, help, helpLabel }: FieldProps) {
  if (help)
    return (
      <HelpField name={name} help={help} helpLabel={helpLabel}>
        {children}
      </HelpField>
    )
  return (
    <label className="field">
      <span>{name}</span>
      {children}
    </label>
  )
}
function HelpField({ name, children, help, helpLabel }: FieldProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const tipId = id + '-help'
  const captionId = id + '-caption'
  // Compound controls (e.g. a frequency interval) retain their individual labels.
  const single =
    isValidElement<ControlProps>(children) &&
    (children.type === 'select' ||
      children.type === 'input' ||
      children.type === Range ||
      children.type === Num)
  const controlId = single ? (children.props.id ?? id) : undefined
  useEffect(() => {
    if (!open) return
    const field = ref.current!
    field.scrollIntoView({ block: 'nearest' })
    const scope = field.closest<HTMLElement>('dialog, aside') ?? field
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && field.getClientRects().length) {
        e.preventDefault()
        setOpen(false)
      }
    }
    scope.addEventListener('keydown', dismiss)
    return () => scope.removeEventListener('keydown', dismiss)
  }, [open])
  return (
    <div ref={ref} className="help-field">
      <div
        className="field"
        role={single ? undefined : 'group'}
        aria-labelledby={single ? undefined : captionId}
        aria-describedby={!single && open ? tipId : undefined}
      >
        <span className="field-caption">
          {single ? <label htmlFor={controlId}>{name}</label> : <span id={captionId}>{name}</span>}
          <button
            type="button"
            className="field-help"
            aria-label={'Справка · ' + (helpLabel ?? name)}
            aria-expanded={open}
            aria-controls={tipId}
            aria-describedby={open ? tipId : undefined}
            onClick={() => setOpen(!open)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') e.stopPropagation()
            }}
          >
            <CircleQuestionMark aria-hidden />
          </button>
        </span>
        {single
          ? cloneElement(children, { id: controlId, 'aria-describedby': open ? tipId : undefined })
          : children}
      </div>
      <p id={tipId} hidden={!open}>
        {open && help}
      </p>
    </div>
  )
}
export function Range({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  label,
  ...control
}: {
  value: number
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  'aria-valuetext'?: string
  onChange: (n: number) => void
  label: string
} & ControlProps) {
  return (
    <input
      {...control}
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
  ...control
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (n: number) => void
  label: string
} & ControlProps) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.value = String(value)
  }, [value])
  return (
    <input
      {...control}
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
