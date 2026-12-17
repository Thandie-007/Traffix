import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, authApi } from './api'
import { useAuth } from './AuthGate'
import { siteHref } from '../links'
import { emailError, nameError, passwordChecks, phoneError, tidyName } from './people'
import { Alert, AuthIcon, Avatar, Dialog, Field, PasswordField } from './ui'

/** The signed-in person's menu. `onManageUsers` appears for administrators only. */
export function ProfileMenu({ onManageUsers, onNotice }: { onManageUsers?: () => void; onNotice?: (message: string) => void }) {
  const { user, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<'profile' | 'password' | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onPointer = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); ref.current?.querySelector<HTMLElement>('.tx-profile-trigger')?.focus() }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
        const index = items.indexOf(document.activeElement as HTMLElement)
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = (action: () => void) => () => { setOpen(false); action() }

  return (
    <div className="tx-profile" ref={ref}>
      <button type="button" className="tx-profile-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={`Your profile: ${user.display_name}, ${user.role_label}`} title={`${user.display_name} · ${user.role_label}`} onClick={() => setOpen(!open)}>
        <Avatar initials={user.initials} size="sm" />
        <span className="tx-profile-copy"><b>{user.display_name}</b><small>{user.role_label}</small></span>
        <AuthIcon name="down" size={15} />
      </button>
      {open && (
        <div className="tx-menu" role="menu" aria-label="Your profile">
          <div className="tx-menu-head">
            <Avatar initials={user.initials} />
            <span><b>{user.display_name}</b><small>{user.email}</small></span>
          </div>
          <button type="button" role="menuitem" onClick={pick(() => setDialog('profile'))}><AuthIcon name="user" size={16} />Edit profile</button>
          <button type="button" role="menuitem" onClick={pick(() => setDialog('password'))}><AuthIcon name="key" size={16} />Change password</button>
          {user.role === 'admin' && onManageUsers && <button type="button" role="menuitem" onClick={pick(onManageUsers)}><AuthIcon name="users" size={16} />Manage users</button>}
          <a role="menuitem" href={siteHref('home')}><AuthIcon name="home" size={16} />TRAFFIX home</a>
          <hr />
          <button type="button" role="menuitem" onClick={pick(() => void signOut('Signed out. Choose a profile to continue.'))}><AuthIcon name="swap" size={16} />Switch user</button>
          <button type="button" role="menuitem" onClick={pick(() => void signOut().then(() => { window.location.href = siteHref('home', '', '?signed_out=1') }))}><AuthIcon name="logout" size={16} />Sign out</button>
        </div>
      )}
      {dialog === 'profile' && <EditProfileDialog onClose={() => setDialog(null)} onSaved={() => onNotice?.('Profile saved.')} />}
      {dialog === 'password' && <ChangePasswordDialog onClose={() => setDialog(null)} onSaved={() => onNotice?.('Password changed.')} />}
    </div>
  )
}

function EditProfileDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { user, setUser } = useAuth()
  const [form, setForm] = useState({ first_names: user.first_names, surname: user.surname, email: user.email, phone: user.phone })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found = { first_names: nameError(form.first_names, 'First name(s)'), surname: nameError(form.surname, 'Surname'), email: emailError(form.email), phone: phoneError(form.phone) }
    if (Object.values(found).some(Boolean)) { setErrors(found); return }
    setBusy(true)
    try {
      setUser(await authApi.updateMe({ first_names: tidyName(form.first_names), surname: tidyName(form.surname), email: form.email.trim(), phone: form.phone.trim() }))
      onSaved()
      onClose()
    } catch (caught) {
      const error = caught instanceof ApiError ? caught : new ApiError('Could not save your profile.', 0)
      setErrors({ [error.field ?? (error.status === 409 ? 'email' : 'form')]: error.message })
      setBusy(false)
    }
  }
  const field = (key: keyof typeof form) => ({ value: form[key], error: errors[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) })

  return (
    <Dialog title="Edit profile" description="Your name appears on surveys, recordings and reviews you work on." onClose={onClose}>
      <form className="tx-dialog-body" onSubmit={(event) => void submit(event)} noValidate>
        <div className="tx-two">
          <Field label="First name(s)" autoComplete="given-name" data-autofocus {...field('first_names')} />
          <Field label="Surname" autoComplete="family-name" {...field('surname')} />
        </div>
        <Field label="Email address" type="email" autoComplete="email" {...field('email')} hint="You sign in with this address." />
        <Field label="Phone number" type="tel" autoComplete="tel" optional {...field('phone')} placeholder="+263 77 123 4567" />
        <p className="tx-hint">Role: <b>{user.role_label}</b>. Only an administrator can change roles.</p>
        {errors.form && <Alert>{errors.form}</Alert>}
        <div className="tx-actions">
          <button type="button" className="tx-button tx-button-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="tx-button tx-button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </div>
      </form>
    </Dialog>
  )
}

function ChangePasswordDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const checks = passwordChecks(password, confirm)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!current) { setError('Enter your current password.'); return }
    const failed = checks.filter((check) => !check.ok)
    if (failed.length) { setError(`New password needs: ${failed.map((check) => check.label.toLowerCase()).join(', ')}.`); return }
    setBusy(true)
    try {
      await authApi.changePassword({ current_password: current, new_password: password })
      onSaved()
      onClose()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not change the password.')
      setBusy(false)
    }
  }

  return (
    <Dialog title="Change password" onClose={onClose}>
      <form className="tx-dialog-body" onSubmit={(event) => void submit(event)} noValidate>
        <PasswordField label="Current password" autoComplete="current-password" data-autofocus value={current} onChange={(event) => setCurrent(event.target.value)} />
        <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <PasswordField label="Type the new password again" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        <ul className="tx-checks">{checks.map((check) => <li key={check.label} className={check.ok ? 'ok' : ''}><AuthIcon name={check.ok ? 'check' : 'close'} size={13} />{check.label}</li>)}</ul>
        {error && <Alert>{error}</Alert>}
        <div className="tx-actions">
          <button type="button" className="tx-button tx-button-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="tx-button tx-button-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
        </div>
      </form>
    </Dialog>
  )
}
