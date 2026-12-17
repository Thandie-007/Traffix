import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, authApi, storageNotice, UNAUTHORIZED_EVENT, type Account, type Person } from './api'
import { RegisterWizard } from './RegisterWizard'
import { emailError } from './people'
import { Alert, AuthIcon, Avatar, BrandMark, Field, PasswordField } from './ui'
import { siteHref } from '../links'
import './auth.css'

export type AppName = 'MONITOR' | 'ENGINEER'

type AuthContextValue = {
  user: Account
  app: AppName
  setUser: (user: Account) => void
  signOut: (message?: string) => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthGate>')
  return value
}

export type PanelScreen = 'sign-in' | 'register' | 'first-run' | 'reset'
type Screen = 'loading' | 'offline' | PanelScreen

const APP_COPY: Record<AppName, { tagline: string; points: string[] }> = {
  MONITOR: {
    tagline: 'Capture intersection footage and turn it into evidence.',
    points: ['Record or upload traffic footage', 'Count road users on this device', 'Every survey shows who recorded it'],
  },
  ENGINEER: {
    tagline: 'Review corrections and govern how TRAFFIX learns.',
    points: ['Approve or reject field corrections', 'Track who submitted and reviewed each one', 'Manage people and roles'],
  },
}

/** Shows sign-in, registration or reset screens until someone is signed in, then the app. */
export function AuthGate({ app, children }: { app: AppName; children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>('loading')
  const [user, setUserState] = useState<Account | null>(null)
  const [notice, setNotice] = useState('')
  const [unavailableMessage, setUnavailableMessage] = useState('')

  const check = useCallback(async () => {
    try {
      const status = await authApi.status()
      setUserState(status.user)
      setUnavailableMessage('')
      if (!status.user) setScreen(status.has_users ? 'sign-in' : 'first-run')
    } catch (caught) {
      setUnavailableMessage(
        caught instanceof ApiError
          ? caught.message
          : 'Cannot reach the TRAFFIX API. Check the service connection.',
      )
      setScreen('offline')
    }
  }, [])

  useEffect(() => { void check() }, [check])

  // Another tab may sign out or switch user; re-check when this tab comes back.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    const onUnauthorized = () => {
      setUserState(null)
      setNotice('Your session has ended. Sign in again to continue.')
      setScreen('sign-in')
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    }
  }, [check])

  const signIn = (account: Account) => {
    setNotice('')
    setUserState(account)
  }

  const signOut = useCallback(async (message = 'You have signed out.') => {
    await authApi.logout().catch(() => undefined)
    setUserState(null)
    setNotice(message)
    setScreen('sign-in')
  }, [])

  const value = useMemo(() => (user ? { user, app, setUser: setUserState, signOut } : null), [user, app, signOut])

  if (value) return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>

  return (
    <div className="tx-auth-page">
      <aside className={`tx-auth-aside tx-auth-aside-photo tx-auth-aside-${app.toLowerCase()}`}>
        <a className="tx-auth-brand" href={siteHref('home')} title="TRAFFIX home"><BrandMark /><span>TRAFFIX<small>{app}</small></span></a>
        <div>
          <p className="tx-auth-tagline">{APP_COPY[app].tagline}</p>
          <ul>{APP_COPY[app].points.map((point) => <li key={point}><AuthIcon name="check" size={15} />{point}</li>)}</ul>
        </div>
        <p className="tx-auth-local"><AuthIcon name="shield" size={15} />{storageNotice()}</p>
      </aside>
      <main className="tx-auth-main">
        <a className="tx-auth-home" href={siteHref('home')}><AuthIcon name="back" size={16} />Back to TRAFFIX home</a>
        <div className={`tx-auth-card${screen === 'register' || screen === 'first-run' ? ' tx-auth-card-wide' : ''}`}>
          {screen === 'loading' && <p className="tx-loading" role="status">Checking your sign-in…</p>}
          {screen === 'offline' && (
            <div className="tx-offline">
              <h1>TRAFFIX is unavailable</h1>
              <p>{unavailableMessage || 'The TRAFFIX service is not responding.'}</p>
              <button type="button" className="tx-button tx-button-primary" onClick={() => { setScreen('loading'); void check() }}>Try again</button>
            </div>
          )}
          {screen !== 'loading' && screen !== 'offline' && <AccountPanel app={app} screen={screen} onScreen={setScreen} notice={notice} onNotice={setNotice} onSignedIn={signIn} />}
        </div>
      </main>
    </div>
  )
}

/**
 * The sign-in, registration wizard and password-reset screens, without a page
 * around them. AuthGate shows it inside each app; the landing site shows it in
 * a dialog. The parent owns which screen is showing.
 */
export function AccountPanel({ app, screen, onScreen, notice, onNotice, onSignedIn }: {
  app: AppName | 'TRAFFIX'
  screen: PanelScreen
  onScreen: (screen: PanelScreen) => void
  notice: string
  onNotice: (notice: string) => void
  onSignedIn: (user: Account) => void
}) {
  if (screen === 'register') return <RegisterWizard mode="self" onDone={onSignedIn} onCancel={() => onScreen('sign-in')} />
  if (screen === 'first-run') return <RegisterWizard mode="first-run" onDone={onSignedIn} />
  if (screen === 'reset') return <ResetPassword onDone={() => { onNotice('Password changed. Sign in with your new password.'); onScreen('sign-in') }} onCancel={() => onScreen('sign-in')} />
  return <SignIn app={app} notice={notice} onSignedIn={onSignedIn} onRegister={() => { onNotice(''); onScreen('register') }} onReset={() => { onNotice(''); onScreen('reset') }} />
}

function SignIn({ app, notice, onSignedIn, onRegister, onReset }: { app: AppName | 'TRAFFIX'; notice: string; onSignedIn: (user: Account) => void; onRegister: () => void; onReset: () => void }) {
  const [profiles, setProfiles] = useState<Person[] | null>(null)
  const [chosen, setChosen] = useState<Person | null>(null)
  const [useEmail, setUseEmail] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    authApi.profiles().then(setProfiles).catch(() => setProfiles([]))
  }, [])

  const choose = (profile: Person | null) => {
    setChosen(profile)
    setPassword('')
    setError('')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (useEmail && emailError(email)) { setError(emailError(email)); return }
    if (!password) { setError('Enter your password.'); return }
    setBusy(true)
    setError('')
    try {
      const { user } = await authApi.login(useEmail ? { email: email.trim(), password } : { user_id: chosen?.id, password })
      onSignedIn(user)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not sign in.')
      setBusy(false)
    }
  }

  const filtered = (profiles ?? []).filter((profile) => !query.trim() || `${profile.display_name} ${profile.role_label}`.toLowerCase().includes(query.trim().toLowerCase()))
  const showPicker = !useEmail && !chosen

  return (
    <div className="tx-signin">
      <div className="tx-wizard-head">
        <h1>{showPicker ? 'Who’s using TRAFFIX?' : 'Sign in'}</h1>
        <p>{showPicker ? (app === 'TRAFFIX' ? 'Choose your profile to continue.' : `Choose your profile to open ${app}.`) : useEmail ? 'Enter the email address and password for your profile.' : 'Enter your password to continue.'}</p>
      </div>
      {notice && showPicker && <Alert tone="info">{notice}</Alert>}

      {showPicker && (
        <>
          {(profiles?.length ?? 0) > 6 && (
            <label className="tx-search"><AuthIcon name="search" size={16} /><input type="search" aria-label="Find your profile" placeholder="Find your profile" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          )}
          {profiles === null ? <p className="tx-loading" role="status">Loading profiles…</p> : (
            <ul className="tx-profiles">
              {filtered.map((profile) => (
                <li key={profile.id}>
                  <button type="button" onClick={() => choose(profile)}>
                    <Avatar initials={profile.initials} />
                    <span><b>{profile.display_name}</b><small>{profile.role_label}</small></span>
                    <AuthIcon name="chevron" size={16} />
                  </button>
                </li>
              ))}
              {filtered.length === 0 && <li className="tx-empty">{query ? `No profile matches “${query}”.` : 'No active profiles. Sign in with your email address instead.'}</li>}
            </ul>
          )}
          <button type="button" className="tx-link" onClick={() => { setUseEmail(true); setError('') }}><AuthIcon name="mail" size={15} />Sign in with email instead</button>
        </>
      )}

      {!showPicker && (
        <form onSubmit={(event) => void submit(event)} noValidate>
          {chosen && !useEmail && (
            <div className="tx-chosen">
              <Avatar initials={chosen.initials} size="lg" />
              <span><b>{chosen.display_name}</b><small>{chosen.role_label}</small></span>
              <button type="button" className="tx-link" onClick={() => choose(null)}>Not you?</button>
            </div>
          )}
          {useEmail && <Field label="Email address" type="email" autoComplete="username" data-autofocus autoFocus value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />}
          <PasswordField label="Password" autoComplete="current-password" autoFocus={!useEmail} value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <Alert>{error}</Alert>}
          <button type="submit" className="tx-button tx-button-primary tx-button-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <div className="tx-row-links">
            <button type="button" className="tx-link" onClick={() => { setUseEmail(false); choose(null) }}><AuthIcon name="back" size={15} />Choose a different profile</button>
            <button type="button" className="tx-link" onClick={onReset}>Forgot password?</button>
          </div>
        </form>
      )}

      <div className="tx-signup">
        <span>New to TRAFFIX?</span>
        <button type="button" className="tx-button tx-button-secondary" onClick={onRegister}><AuthIcon name="plus" size={16} />Create an account</button>
      </div>
    </div>
  )
}

function ResetPassword({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = emailError(email)
      || (code.replace(/[\s-]/g, '').length !== 8 ? 'Enter the 8-character reset code, like 7K4P-92QX.' : '')
      || (password.length < 8 || !/\p{L}/u.test(password) || !/\d/.test(password) ? 'New password needs at least 8 characters, a letter and a number.' : '')
      || (password !== confirm ? 'The two new passwords do not match.' : '')
    if (problem) { setError(problem); return }
    setBusy(true)
    setError('')
    try {
      await authApi.reset({ email: email.trim(), code, new_password: password })
      onDone()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reset the password.')
      setBusy(false)
    }
  }

  return (
    <form className="tx-signin" onSubmit={(event) => void submit(event)} noValidate>
      <div className="tx-wizard-head">
        <h1>Reset your password</h1>
        <p>TRAFFIX runs on this device and cannot send email. Ask an administrator for a reset code (ENGINEER › Users › Reset code). Codes last 30 minutes and work once.</p>
      </div>
      <Field label="Email address" type="email" autoComplete="username" autoFocus value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
      <Field label="Reset code" autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="e.g. 7K4P-92QX" maxLength={12} />
      <PasswordField label="New password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} hint="At least 8 characters, with a letter and a number." />
      <PasswordField label="Type the new password again" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
      {error && <Alert>{error}</Alert>}
      <div className="tx-actions">
        <button type="button" className="tx-button tx-button-secondary" onClick={onCancel}><AuthIcon name="back" size={16} />Back to sign in</button>
        <button type="submit" className="tx-button tx-button-primary" disabled={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
      </div>
    </form>
  )
}
