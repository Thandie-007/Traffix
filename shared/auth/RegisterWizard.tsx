import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, authApi, type Account, type NewAccount, type Role } from './api'
import { emailError, initialsOf, nameError, passwordChecks, phoneError, ROLE_OPTIONS, roleLabel, tidyName } from './people'
import { Alert, AuthIcon, Avatar, Field, PasswordField } from './ui'
import { homeSiteFor } from '../links'

/**
 * first-run: nobody has an account yet, so this person becomes the administrator.
 * self:      someone registering themself on the sign-in screen.
 * admin:     an administrator adding a person (no sign-in happens).
 */
export type WizardMode = 'first-run' | 'self' | 'admin'

const STEPS = ['Name', 'Contact', 'Role', 'Password', 'Review'] as const
type Errors = Partial<Record<keyof NewAccount | 'confirm', string>>

const FIELD_STEP: Record<string, number> = { first_names: 0, surname: 0, email: 1, phone: 1, role: 2, password: 3 }

export function RegisterWizard({ mode, onDone, onCancel }: { mode: WizardMode; onDone: (account: Account) => void; onCancel?: () => void }) {
  const [step, setStep] = useState(0)
  const [form, setForm] = useState<NewAccount>({ first_names: '', surname: '', email: '', phone: '', role: mode === 'first-run' ? 'admin' : 'field_monitor', password: '' })
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [serverError, setServerError] = useState('')
  const [busy, setBusy] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  // Each step starts with focus on its first field; the review step on its main button.
  useEffect(() => {
    const form = formRef.current
    const target = form?.querySelector<HTMLElement>('.tx-step-body [data-autofocus]')
      ?? form?.querySelector<HTMLElement>('.tx-step-body input')
      ?? form?.querySelector<HTMLElement>('.tx-actions button[type="submit"]')
    target?.focus()
  }, [step])

  const roles = ROLE_OPTIONS.filter((option) => (mode === 'admin' ? true : mode === 'first-run' ? option.value === 'admin' : option.value !== 'admin'))
  const set = (key: keyof NewAccount, value: string) => {
    setForm({ ...form, [key]: value })
    if (errors[key]) setErrors({ ...errors, [key]: undefined })
  }

  const validate = (index: number): Errors => {
    if (index === 0) return { first_names: nameError(form.first_names, 'First name(s)'), surname: nameError(form.surname, 'Surname') }
    if (index === 1) return { email: emailError(form.email), phone: phoneError(form.phone) }
    if (index === 3) {
      const failed = passwordChecks(form.password, confirm).filter((check) => !check.ok)
      const mismatch = failed.find((check) => check.label === 'Both passwords match')
      const weak = failed.filter((check) => check !== mismatch)
      return { password: weak.length ? `Password needs: ${weak.map((check) => check.label.toLowerCase()).join(', ')}.` : '', confirm: !weak.length && mismatch ? 'The two passwords do not match.' : '' }
    }
    return {}
  }

  const next = (event?: FormEvent) => {
    event?.preventDefault()
    const found = validate(step)
    if (Object.values(found).some(Boolean)) {
      setErrors(found)
      return
    }
    setErrors({})
    if (step < STEPS.length - 1) setStep(step + 1)
    else void submit()
  }

  const submit = async () => {
    setBusy(true)
    setServerError('')
    const body = { ...form, first_names: tidyName(form.first_names), surname: tidyName(form.surname), email: form.email.trim(), phone: form.phone.trim() }
    try {
      const account = mode === 'admin' ? await authApi.createUser(body) : (await authApi.register(body)).user
      onDone(account)
    } catch (caught) {
      const error = caught instanceof ApiError ? caught : new ApiError('Could not create the account.', 0)
      setBusy(false)
      if (error.field && error.field in FIELD_STEP) {
        setStep(FIELD_STEP[error.field])
        setErrors({ [error.field]: error.message })
      } else if (error.status === 409) {
        setStep(1)
        setErrors({ email: error.message })
      } else {
        setServerError(error.message)
      }
    }
  }

  const title = mode === 'first-run' ? 'Set up TRAFFIX' : mode === 'admin' ? 'Add a person' : 'Create your account'
  const checks = passwordChecks(form.password, confirm)

  return (
    <form className="tx-wizard" data-step={step} onSubmit={next} noValidate ref={formRef}>
      <div className="tx-wizard-visual" aria-hidden="true">
        <span className="tx-wizard-photo tx-wizard-photo-0" />
        <span className="tx-wizard-photo tx-wizard-photo-1" />
        <span className="tx-wizard-photo tx-wizard-photo-2" />
        <span className="tx-wizard-photo tx-wizard-photo-3" />
        <span className="tx-wizard-photo tx-wizard-photo-4" />
        <span className="tx-wizard-visual-label">TRAFFIX / FIELD SYSTEMS</span>
        <span className="tx-wizard-visual-index">0{step + 1} / 05</span>
      </div>
      <div className="tx-wizard-head">
        <h1>{title}</h1>
        <p>{mode === 'first-run'
          ? 'No one has an account yet. The first account looks after this install as its administrator.'
          : mode === 'admin'
            ? 'Set up their profile and a starting password to hand over in person.'
            : 'Five short steps. Your profile records who captured, analyzed and reviewed each piece of work.'}</p>
      </div>

      <ol className="tx-steps" aria-label="Registration steps">
        {STEPS.map((label, index) => (
          <li key={label} className={index < step ? 'done' : index === step ? 'current' : ''} aria-current={index === step ? 'step' : undefined}>
            <span className="tx-step-dot">{index < step ? <AuthIcon name="check" size={13} /> : index + 1}</span>
            <span className="tx-step-label">{label}</span>
          </li>
        ))}
      </ol>
      <p className="tx-step-count">Step {step + 1} of {STEPS.length}: <b>{STEPS[step]}</b></p>

      <div className="tx-step-body">
        {step === 0 && (
          <>
            <div className="tx-two">
              <Field label="First name(s)" autoComplete="given-name" data-autofocus value={form.first_names} error={errors.first_names} onChange={(event) => set('first_names', event.target.value)} placeholder="e.g. Tafadzwa Rufaro" />
              <Field label="Surname" autoComplete="family-name" value={form.surname} error={errors.surname} onChange={(event) => set('surname', event.target.value)} placeholder="e.g. Moyo" />
            </div>
            <p className="tx-hint">Type names exactly as they should appear, including capitals, hyphens and apostrophes, like “van der Merwe” or “O’Neil”.</p>
            {(form.first_names.trim() || form.surname.trim()) && (
              <div className="tx-preview"><Avatar initials={initialsOf(form.first_names, form.surname)} /><span><b>{tidyName(`${form.first_names} ${form.surname}`)}</b><small>How your name will appear</small></span></div>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <Field label="Email address" type="email" autoComplete="email" data-autofocus value={form.email} error={errors.email} onChange={(event) => set('email', event.target.value)} placeholder="name@example.com" hint={mode === 'admin' ? 'They will sign in with this address.' : 'You sign in with this address. It is only visible to you and administrators.'} />
            <Field label="Phone number" type="tel" autoComplete="tel" optional value={form.phone} error={errors.phone} onChange={(event) => set('phone', event.target.value)} placeholder="+263 77 123 4567" hint="Lets the team reach you in the field. Include the country code." />
          </>
        )}

        {step === 2 && (
          <fieldset className="tx-roles">
            <legend>{mode === 'admin' ? 'What will they do in TRAFFIX?' : 'What will you do in TRAFFIX?'}</legend>
            {roles.map((option) => (
              <label key={option.value} className={`tx-role${form.role === option.value ? ' selected' : ''}`}>
                <input type="radio" name="role" value={option.value} checked={form.role === option.value} onChange={() => set('role', option.value as Role)} data-autofocus={form.role === option.value ? true : undefined} />
                <span><b>{option.label}</b><small>{option.description}</small><em className={`tx-role-app tx-role-app-${homeSiteFor(option.value)}`}>Starts in {homeSiteFor(option.value) === 'monitor' ? 'MONITOR' : 'ENGINEER'}</em></span>
              </label>
            ))}
            {mode === 'self' && <p className="tx-hint">Only an administrator can give someone the Administrator role.</p>}
          </fieldset>
        )}

        {step === 3 && (
          <>
            <PasswordField label={mode === 'admin' ? 'Starting password' : 'Password'} autoComplete="new-password" data-autofocus value={form.password} error={errors.password} onChange={(event) => set('password', event.target.value)} />
            <PasswordField label="Type the password again" autoComplete="new-password" value={confirm} error={errors.confirm} onChange={(event) => { setConfirm(event.target.value); if (errors.confirm) setErrors({ ...errors, confirm: undefined }) }} />
            <ul className="tx-checks" aria-label="Password requirements">
              {checks.map((check) => <li key={check.label} className={check.ok ? 'ok' : ''}><AuthIcon name={check.ok ? 'check' : 'close'} size={13} />{check.label}</li>)}
            </ul>
          </>
        )}

        {step === 4 && (
          <dl className="tx-review">
            <ReviewRow label="First name(s)" value={tidyName(form.first_names)} onEdit={() => setStep(0)} />
            <ReviewRow label="Surname" value={tidyName(form.surname)} onEdit={() => setStep(0)} />
            <ReviewRow label="Email address" value={form.email.trim()} onEdit={() => setStep(1)} />
            <ReviewRow label="Phone number" value={form.phone.trim() || 'Not given'} onEdit={() => setStep(1)} />
            <ReviewRow label="Role" value={roleLabel(form.role)} onEdit={() => setStep(2)} />
            <ReviewRow label="Password" value="Set (hidden)" onEdit={() => setStep(3)} />
          </dl>
        )}
      </div>

      {serverError && <Alert>{serverError}</Alert>}

      <div className="tx-actions">
        {step > 0
          ? <button type="button" className="tx-button tx-button-secondary" onClick={() => { setErrors({}); setStep(step - 1) }}><AuthIcon name="back" size={16} />Back</button>
          : onCancel ? <button type="button" className="tx-button tx-button-secondary" onClick={onCancel}>{mode === 'admin' ? 'Cancel' : 'Back to sign in'}</button> : <span />}
        <button type="submit" className="tx-button tx-button-primary" disabled={busy}>
          {step < STEPS.length - 1 ? <>Continue<AuthIcon name="chevron" size={16} /></> : busy ? 'Creating account…' : mode === 'admin' ? 'Add person' : 'Create account'}
        </button>
      </div>
    </form>
  )
}

function ReviewRow({ label, value, onEdit }: { label: string; value: string; onEdit: () => void }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      <button type="button" className="tx-link" onClick={onEdit} aria-label={`Change ${label.toLowerCase()}`}>Change</button>
    </div>
  )
}
