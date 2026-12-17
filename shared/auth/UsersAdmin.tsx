import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, authApi, type Account, type Role } from './api'
import { useAuth } from './AuthGate'
import { emailError, formatWhen, nameError, phoneError, ROLE_OPTIONS, tidyName } from './people'
import { RegisterWizard } from './RegisterWizard'
import { Alert, AuthIcon, Avatar, Dialog, Field } from './ui'

/**
 * Administrator page for people and roles. `renderHeader` lets each app wrap it
 * in its own page heading; the "Add person" button is passed in as `actions`.
 */
export function UsersAdmin({ renderHeader, onNotice }: { renderHeader: (actions: ReactNode) => ReactNode; onNotice: (message: string) => void }) {
  const { user: me, setUser } = useAuth()
  const [people, setPeople] = useState<Account[] | null>(null)
  const [showInactive, setShowInactive] = useState(false)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Account | null>(null)
  const [code, setCode] = useState<{ person: Account; code: string; expires_at: string } | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    authApi.listUsers(true).then((list) => { setPeople(list); setError('') }).catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'Could not load people.'))
  }, [])
  useEffect(load, [load])

  const change = async (person: Account, changes: { role?: Role; active?: boolean }, message: string) => {
    try {
      const updated = await authApi.updateUser(person.id, changes)
      if (updated.id === me.id) setUser(updated)
      onNotice(message)
      load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That change did not save.')
    }
  }

  const issueCode = async (person: Account) => {
    try {
      setCode({ person, ...(await authApi.issueResetCode(person.id)) })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create a reset code.')
    }
  }

  const visible = (people ?? []).filter((person) => showInactive || person.active)
  const inactiveCount = (people ?? []).filter((person) => !person.active).length

  return (
    <>
      {renderHeader(<button type="button" className="tx-button tx-button-primary" onClick={() => setAdding(true)}><AuthIcon name="plus" size={16} />Add person</button>)}
      {error && <Alert>{error}</Alert>}
      <section className="tx-card">
        <div className="tx-card-head">
          <div><h2>People</h2><p>{people ? `${people.length - inactiveCount} active${inactiveCount ? ` · ${inactiveCount} switched off` : ''}` : 'Loading…'}</p></div>
          {inactiveCount > 0 && (
            <label className="tx-toggle"><input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />Show switched-off profiles</label>
          )}
        </div>
        <div className="tx-table-wrap">
          <table className="tx-table">
            <thead><tr><th scope="col">Person</th><th scope="col">Contact</th><th scope="col">Role</th><th scope="col">Last signed in</th><th scope="col"><span className="tx-sr">Actions</span></th></tr></thead>
            <tbody>
              {visible.map((person) => (
                <tr key={person.id} className={person.active ? '' : 'inactive'}>
                  <td>
                    <div className="tx-person">
                      <Avatar initials={person.initials} muted={!person.active} />
                      <span>
                        <b>{person.display_name}{person.id === me.id && <em> (you)</em>}</b>
                        <small>First name(s): {person.first_names} · Surname: {person.surname}</small>
                        {!person.active && <span className="tx-pill tx-pill-muted">Switched off</span>}
                      </span>
                    </div>
                  </td>
                  <td><span className="tx-contact">{person.email}<small>{person.phone || 'No phone'}</small></span></td>
                  <td>
                    <select aria-label={`Role for ${person.display_name}`} value={person.role} disabled={!person.active} onChange={(event) => void change(person, { role: event.target.value as Role }, `${person.display_name} is now ${ROLE_OPTIONS.find((option) => option.value === event.target.value)?.label}.`)}>
                      {ROLE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </td>
                  <td className="tx-muted">{formatWhen(person.last_sign_in_at)}</td>
                  <td>
                    <div className="tx-row-actions">
                      <button type="button" className="tx-icon-button" aria-label={`Edit ${person.display_name}`} title="Edit details" onClick={() => setEditing(person)}><AuthIcon name="edit" size={15} /></button>
                      <button type="button" className="tx-icon-button" aria-label={`Reset code for ${person.display_name}`} title="Create a password reset code" disabled={!person.active} onClick={() => void issueCode(person)}><AuthIcon name="key" size={15} /></button>
                      {person.id !== me.id && (
                        <button type="button" className={`tx-icon-button${person.active ? ' danger' : ''}`} aria-label={`${person.active ? 'Switch off' : 'Turn on'} ${person.display_name}`} title={person.active ? 'Switch off (keeps their history)' : 'Turn back on'} onClick={() => void change(person, { active: !person.active }, person.active ? `${person.display_name} is switched off and signed out.` : `${person.display_name} can sign in again.`)}><AuthIcon name="power" size={15} /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {people && visible.length === 0 && <p className="tx-empty">No people to show.</p>}
        </div>
        <p className="tx-card-foot"><AuthIcon name="shield" size={14} />Profiles are switched off rather than deleted, so surveys and reviews keep their author.</p>
      </section>

      {adding && (
        <Dialog title="Add a person" onClose={() => setAdding(false)} wide>
          <RegisterWizard mode="admin" onCancel={() => setAdding(false)} onDone={(account) => { setAdding(false); onNotice(`${account.display_name} added. Hand over their starting password in person.`); load() }} />
        </Dialog>
      )}
      {editing && <EditPersonDialog person={editing} onClose={() => setEditing(null)} onSaved={(updated) => { if (updated.id === me.id) setUser(updated); onNotice('Details saved.'); load() }} />}
      {code && (
        <Dialog title="Password reset code" description={`Give this code to ${code.person.display_name} in person. It works once and expires at ${formatWhen(code.expires_at)}.`} onClose={() => setCode(null)}>
          <div className="tx-dialog-body">
            <p className="tx-code" aria-label={`Reset code ${code.code.split('').join(' ')}`}>{code.code}</p>
            <p className="tx-hint">They choose <b>Forgot password?</b> on the sign-in screen and enter their email address ({code.person.email}), this code and a new password.</p>
            <div className="tx-actions">
              <button type="button" className="tx-button tx-button-secondary" onClick={() => void navigator.clipboard?.writeText(code.code).then(() => onNotice('Code copied.'))}><AuthIcon name="copy" size={15} />Copy code</button>
              <button type="button" className="tx-button tx-button-primary" data-autofocus onClick={() => setCode(null)}>Done</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  )
}

function EditPersonDialog({ person, onClose, onSaved }: { person: Account; onClose: () => void; onSaved: (account: Account) => void }) {
  const [form, setForm] = useState({ first_names: person.first_names, surname: person.surname, email: person.email, phone: person.phone })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found = { first_names: nameError(form.first_names, 'First name(s)'), surname: nameError(form.surname, 'Surname'), email: emailError(form.email), phone: phoneError(form.phone) }
    if (Object.values(found).some(Boolean)) { setErrors(found); return }
    setBusy(true)
    try {
      onSaved(await authApi.updateUser(person.id, { first_names: tidyName(form.first_names), surname: tidyName(form.surname), email: form.email.trim(), phone: form.phone.trim() }))
      onClose()
    } catch (caught) {
      const error = caught instanceof ApiError ? caught : new ApiError('Could not save.', 0)
      setErrors({ [error.field ?? (error.status === 409 ? 'email' : 'form')]: error.message })
      setBusy(false)
    }
  }
  const field = (key: keyof typeof form) => ({ value: form[key], error: errors[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) })
  return (
    <Dialog title={`Edit ${person.display_name}`} onClose={onClose}>
      <form className="tx-dialog-body" onSubmit={(event) => void submit(event)} noValidate>
        <div className="tx-two">
          <Field label="First name(s)" data-autofocus {...field('first_names')} />
          <Field label="Surname" {...field('surname')} />
        </div>
        <Field label="Email address" type="email" {...field('email')} />
        <Field label="Phone number" type="tel" optional {...field('phone')} />
        {errors.form && <Alert>{errors.form}</Alert>}
        <div className="tx-actions">
          <button type="button" className="tx-button tx-button-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="tx-button tx-button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
        </div>
      </form>
    </Dialog>
  )
}
