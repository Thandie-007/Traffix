import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import traffixIcon from '../assets/traffix-icon.svg'
import traffixWordmark from '../assets/traffix-wordmark.svg'

const paths = {
  check: <path d="m5 12 4 4L19 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  chevron: <path d="m9 18 6-6-6-6" />,
  back: <path d="m15 18-6-6 6-6" />,
  down: <path d="m7 10 5 5 5-5" />,
  eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.2 6.2C3.6 8 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.8-1.8" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  home: <><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10" /><path d="M10 20v-6h4v6" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>,
  key: <><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14 9l2 2" /></>,
  logout: <><path d="M15 4h4v16h-4" /><path d="M10 8l-4 4 4 4M6 12h11" /></>,
  swap: <><path d="M7 4 3 8l4 4" /><path d="M3 8h14" /><path d="m17 20 4-4-4-4" /><path d="M21 16H7" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  shield: <><path d="M12 3 4.5 6v5.5c0 4.5 3.2 7.7 7.5 9.5 4.3-1.8 7.5-5 7.5-9.5V6z" /><path d="m9 12 2 2 4-4" /></>,
  alert: <><path d="M12 3 2.8 20h18.4z" /><path d="M12 9v4m0 3h.01" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
  power: <><path d="M12 3v8" /><path d="M6.4 6.4a8 8 0 1 0 11.2 0" /></>,
}

export type AuthIconName = keyof typeof paths

export function AuthIcon({ name, size = 18 }: { name: AuthIconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}

export function Avatar({ initials, size = 'md', muted = false }: { initials: string; size?: 'sm' | 'md' | 'lg'; muted?: boolean }) {
  return <span className={`tx-avatar tx-avatar-${size}${muted ? ' tx-avatar-muted' : ''}`} aria-hidden="true">{initials || '?'}</span>
}

export function BrandMark() {
  return <img className="tx-brand-mark" src={traffixIcon} alt="" aria-hidden="true" />
}

export function BrandLogo({ className = '' }: { className?: string }) {
  return (
    <img
      className={`tx-brand-logo${className ? ` ${className}` : ''}`}
      src={traffixWordmark}
      alt="TRAFFIX — Traffic Observation and Intersection Engineering"
    />
  )
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: ReactNode
  error?: string
  optional?: boolean
}

export function Field({ label, hint, error, optional, id, ...input }: FieldProps) {
  const generated = useId()
  const inputId = id ?? generated
  const describedBy = [hint ? `${inputId}-hint` : '', error ? `${inputId}-error` : ''].filter(Boolean).join(' ') || undefined
  return (
    <div className={`tx-field${error ? ' tx-field-invalid' : ''}`}>
      <label htmlFor={inputId}>{label}{optional && <span className="tx-optional">optional</span>}</label>
      <input id={inputId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {hint && !error && <p className="tx-hint" id={`${inputId}-hint`}>{hint}</p>}
      {error && <p className="tx-error" id={`${inputId}-error`}><AuthIcon name="alert" size={14} />{error}</p>}
    </div>
  )
}

export function PasswordField(props: Omit<FieldProps, 'type'>) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="tx-password">
      <Field {...props} type={visible ? 'text' : 'password'} />
      <button type="button" className="tx-reveal" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(!visible)}>
        <AuthIcon name={visible ? 'eyeOff' : 'eye'} size={17} />
      </button>
    </div>
  )
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info'; children: ReactNode }) {
  return (
    <p className={`tx-alert tx-alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <AuthIcon name={tone === 'error' ? 'alert' : tone === 'success' ? 'check' : 'shield'} size={16} />
      <span>{children}</span>
    </p>
  )
}

/** Modal dialog: Escape and the backdrop close it, Tab stays inside, focus returns afterwards. */
export function Dialog({ title, description, onClose, children, wide = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLElement>('input, select, button:not(.tx-dialog-close)')
    first?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); closeRef.current() }
      if (event.key !== 'Tab' || !ref.current) return
      const focusable = ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea, [href]')
      const start = focusable[0]
      const end = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end?.focus() }
      else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start?.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      previous?.focus()
    }
  }, [])
  return (
    <div className="tx-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className={`tx-dialog${wide ? ' tx-dialog-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="tx-dialog-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="tx-icon-button tx-dialog-close" aria-label="Close" onClick={onClose}><AuthIcon name="close" size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
