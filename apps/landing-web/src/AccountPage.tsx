import { useEffect, useRef } from 'react'
import { AccountPanel, BrandMark, storageNotice, type Account, type PanelScreen } from '../../../shared/auth'

const COPY: Record<'sign-in' | 'join', { tagline: string; points: string[] }> = {
  'sign-in': {
    tagline: 'Welcome back. Pick up where you left off.',
    points: ['Your role opens the right app', 'Surveys, analyses and reviews keep your name', 'One sign-in covers MONITOR and ENGINEER'],
  },
  join: {
    tagline: 'Join TRAFFIX in five short steps.',
    points: ['Your name, contact and role', 'A password only you know', 'Every piece of work is credited to you'],
  },
}

function Tick() {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>
}

/**
 * Sign in and Join as full pages (not a pop-up), with the same layout the apps use.
 * The parent owns which screen is showing and keeps it in the address bar.
 */
export function AccountPage({ screen, onScreen, notice, onNotice, onSignedIn, onHome }: {
  screen: PanelScreen
  onScreen: (screen: PanelScreen) => void
  notice: string
  onNotice: (value: string) => void
  onSignedIn: (user: Account) => void
  onHome: () => void
}) {
  const mainRef = useRef<HTMLElement>(null)
  const joining = screen === 'register' || screen === 'first-run'
  const copy = COPY[joining ? 'join' : 'sign-in']

  useEffect(() => {
    const previousTitle = document.title
    window.scrollTo({ top: 0 })
    document.title = joining ? 'Join TRAFFIX' : 'Sign in · TRAFFIX'
    mainRef.current?.querySelector<HTMLElement>('[data-autofocus], input, .tx-profiles button')?.focus()
    return () => { document.title = previousTitle }
  }, [joining])

  return (
    <div className="tx-auth-page landing-account-page">
      <aside className="tx-auth-aside">
        <a className="tx-auth-brand" href="#top" title="TRAFFIX home" onClick={(event) => { event.preventDefault(); onHome() }}><BrandMark /><span>TRAFFIX</span></a>
        <div>
          <p className="tx-auth-tagline">{copy.tagline}</p>
          <ul>{copy.points.map((point) => <li key={point}><Tick />{point}</li>)}</ul>
        </div>
        <p className="tx-auth-local">{storageNotice()}</p>
      </aside>
      <main className="tx-auth-main" ref={mainRef}>
        <a className="tx-auth-home" href="#top" onClick={(event) => { event.preventDefault(); onHome() }}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>
          Back to TRAFFIX home
        </a>
        <div className={`tx-auth-card${joining ? ' tx-auth-card-wide' : ''}`}>
          <AccountPanel app="TRAFFIX" screen={screen} onScreen={onScreen} notice={notice} onNotice={onNotice} onSignedIn={onSignedIn} />
        </div>
      </main>
    </div>
  )
}
