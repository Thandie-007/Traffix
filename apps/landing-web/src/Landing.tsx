import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { authApi, Avatar, BrandLogo, homeSiteFor, siteHref, storageNotice, type Account, type PanelScreen } from '../../../shared/auth'
import { AccountPage } from './AccountPage'
import { ACCOUNT_HASH, screenFromHash } from './accountRoutes'
import './landing.css'

type Status = { loaded: boolean; hasUsers: boolean; user: Account | null }

const YEAR = new Date().getFullYear()
const APP_NAME = { monitor: 'MONITOR', engineer: 'ENGINEER' } as const

const ROLES = [
  { role: 'field_monitor', name: 'Field monitor', text: 'Records and uploads intersection footage, then submits corrections when a count looks wrong.' },
  { role: 'engineer', name: 'Engineer', text: 'Runs analysis, reads the results and approves corrections that hold up to evidence.' },
  { role: 'reviewer', name: 'Reviewer', text: 'Checks every submitted correction and decides what the system may learn from.' },
  { role: 'admin', name: 'Administrator', text: 'Looks after people, roles and password resets for this TRAFFIX install.' },
] as const

const STEPS = [
  { title: 'Record', text: 'Film an intersection on a phone or upload footage you already have.', icon: 'camera' },
  { title: 'Count', text: 'Road users are detected and tracked by class, right on this device.', icon: 'scan' },
  { title: 'Review', text: 'Engineers check results; a different reviewer approves each correction.', icon: 'shield' },
  { title: 'Improve', text: 'Only approved examples are exported to make the next model better.', icon: 'spark' },
] as const

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
    scan: <><path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3" /><rect x="8" y="9" width="8" height="6" rx="1.5" /></>,
    shield: <><path d="M12 3 4.5 6v5.5c0 4.5 3.2 7.7 7.5 9.5 4.3-1.8 7.5-5 7.5-9.5V6z" /><path d="m9 12 2 2 4-4" /></>,
    spark: <><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    video: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3" /></>,
    chart: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 5-6" /></>,
    users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
    lock: <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  }
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>
}

/** Fades sections in as they scroll into view (skipped when motion is reduced). */
function useReveal(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      items.forEach((item) => item.classList.add('is-visible'))
      return
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible')
          observer.unobserve(entry.target)
        }
      }
    }, { threshold: 0.15 })
    items.forEach((item) => observer.observe(item))
    return () => observer.disconnect()
  }, [enabled])
}

function IntersectionScene() {
  return (
    <div className="scene" aria-hidden="true">
      <svg className="scene-svg" viewBox="0 0 600 540" role="presentation">
        <defs>
          <clipPath id="blob">
            <path d="M302 18c96-8 196 26 251 105 52 75 46 176 10 260-37 86-114 147-206 153-95 7-205-22-268-96C27 365 10 262 44 176 80 86 186 27 302 18Z" />
          </clipPath>
          <linearGradient id="asphalt" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#1b3252" />
            <stop offset="1" stopColor="#0f2340" />
          </linearGradient>
        </defs>
        <g clipPath="url(#blob)">
          <rect width="600" height="540" fill="url(#asphalt)" />
          {/* city blocks */}
          <g fill="#243f66">
            <rect x="20" y="20" width="200" height="170" rx="14" /><rect x="380" y="20" width="220" height="170" rx="14" />
            <rect x="20" y="350" width="200" height="190" rx="14" /><rect x="380" y="350" width="220" height="190" rx="14" />
          </g>
          <g fill="#2d5a4f" opacity=".75">
            <circle cx="80" cy="80" r="22" /><circle cx="130" cy="120" r="16" /><circle cx="500" cy="440" r="24" /><circle cx="455" cy="480" r="14" />
          </g>
          {/* roads */}
          <rect x="0" y="210" width="600" height="120" fill="#33475f" />
          <rect x="240" y="0" width="120" height="540" fill="#33475f" />
          <g stroke="#e8eef8" strokeWidth="3" strokeDasharray="16 14" opacity=".55">
            <path d="M0 270h230M370 270h230M300 0v200M300 340v200" />
          </g>
          {/* crossings */}
          <g fill="#e8eef8" opacity=".8">
            {[0, 1, 2, 3, 4, 5].map((i) => <rect key={`n${i}`} x={250 + i * 18} y={192} width="10" height="14" rx="1" />)}
            {[0, 1, 2, 3, 4, 5].map((i) => <rect key={`s${i}`} x={250 + i * 18} y={334} width="10" height="14" rx="1" />)}
          </g>
          {/* signals */}
          <circle className="signal signal-a" cx="372" cy="200" r="6" />
          <circle className="signal signal-b" cx="228" cy="340" r="6" />

          {/* vehicles with detection boxes */}
          <g className="lane lane-east">
            <g className="vehicle">
              <rect x="0" y="282" width="46" height="24" rx="6" fill="#f5a524" />
              <rect x="30" y="286" width="10" height="16" rx="2" fill="#0b1a2e" opacity=".55" />
              <rect className="box box-teal" x="-6" y="276" width="58" height="36" rx="4" />
              <text className="box-label" x="-6" y="270">car 0.94</text>
            </g>
          </g>
          <g className="lane lane-east lane-delay">
            <g className="vehicle">
              <rect x="0" y="284" width="70" height="26" rx="6" fill="#e8eef8" />
              <rect x="54" y="288" width="10" height="18" rx="2" fill="#0b1a2e" opacity=".45" />
              <rect className="box box-amber" x="-6" y="278" width="82" height="38" rx="4" />
              <text className="box-label box-label-amber" x="-6" y="272">kombi 0.88</text>
            </g>
          </g>
          <g className="lane lane-west">
            <g className="vehicle">
              <rect x="0" y="232" width="46" height="24" rx="6" fill="#5ec8b9" />
              <rect x="6" y="236" width="10" height="16" rx="2" fill="#0b1a2e" opacity=".5" />
              <rect className="box box-teal" x="-6" y="226" width="58" height="36" rx="4" />
              <text className="box-label" x="-6" y="220">car 0.91</text>
            </g>
          </g>
          <g className="lane lane-south">
            <g className="vehicle">
              <rect x="312" y="0" width="24" height="46" rx="6" fill="#8b84ff" />
              <rect x="316" y="30" width="16" height="10" rx="2" fill="#0b1a2e" opacity=".5" />
              <rect className="box box-indigo" x="306" y="-6" width="36" height="58" rx="4" />
              <text className="box-label box-label-indigo" x="346" y="10">car 0.97</text>
            </g>
          </g>
          <g className="lane lane-north">
            <g className="vehicle">
              <rect x="262" y="0" width="26" height="64" rx="6" fill="#f26d6d" />
              <rect x="266" y="6" width="18" height="10" rx="2" fill="#0b1a2e" opacity=".45" />
              <rect className="box box-teal" x="256" y="-6" width="38" height="76" rx="4" />
              <text className="box-label" x="186" y="10">bus 0.89</text>
            </g>
          </g>
          <g className="walker">
            <circle cx="0" cy="341" r="5" fill="#ffd27a" />
            <rect className="box box-amber" x="-9" y="331" width="18" height="20" rx="3" />
          </g>
          {/* scan line */}
          <rect className="scanline" x="0" y="0" width="600" height="3" fill="#5ec8b9" opacity=".5" />
        </g>
        <path className="blob-outline" d="M302 18c96-8 196 26 251 105 52 75 46 176 10 260-37 86-114 147-206 153-95 7-205-22-268-96C27 365 10 262 44 176 80 86 186 27 302 18Z" />
      </svg>
      <div className="float-card float-card-count">
        <span className="float-icon teal"><Icon name="scan" size={18} /></span>
        <span><small>Example peak-hour survey</small><b>1,284 road users</b></span>
      </div>
      <div className="float-card float-card-review">
        <span className="float-icon indigo"><Icon name="shield" size={18} /></span>
        <span><small>Example correction</small><b>Approved by a reviewer</b></span>
      </div>
      <p className="scene-caption">Illustration · sample data</p>
    </div>
  )
}

export default function Landing() {
  const [status, setStatus] = useState<Status>({ loaded: false, hasUsers: true, user: null })
  const [panel, setPanel] = useState<PanelScreen | null>(() => {
    const params = new URLSearchParams(window.location.search)
    return screenFromHash(window.location.hash) ?? (params.has('join') ? 'register' : params.has('signin') ? 'sign-in' : null)
  })
  const [notice, setNotice] = useState('')
  const [toast, setToast] = useState(() => new URLSearchParams(window.location.search).has('signed_out') ? 'You have signed out. See you next time.' : '')
  const [leaving, setLeaving] = useState<Account | null>(null)
  useReveal(panel === null)

  const loadStatus = useCallback(() => {
    authApi.status()
      .then((result) => setStatus({ loaded: true, hasUsers: result.has_users, user: result.user }))
      .catch(() => setStatus({ loaded: true, hasUsers: true, user: null }))
  }, [])
  useEffect(loadStatus, [loadStatus])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Tidy one-off query flags (?join, ?signin, ?signed_out) out of the address bar.
  useEffect(() => {
    if (!window.location.search) return
    const params = new URLSearchParams(window.location.search)
    const hash = params.has('join') ? ACCOUNT_HASH.register : params.has('signin') ? ACCOUNT_HASH['sign-in'] : window.location.hash
    window.history.replaceState(null, '', window.location.pathname + hash)
  }, [])

  // Sign in and Join are pages with their own address (#sign-in, #join), so Back returns to the landing page.
  useEffect(() => {
    const onHash = () => {
      const next = screenFromHash(window.location.hash)
      setPanel((current) => (next === null ? null : current === 'reset' && next === 'sign-in' ? current : next))
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const open = (screen: 'sign-in' | 'register') => {
    setNotice('')
    setPanel(screen)
    if (window.location.hash !== ACCOUNT_HASH[screen]) window.location.hash = ACCOUNT_HASH[screen]
  }

  // Screens inside the account page (register, sign in, reset) keep the address bar in step.
  const changeScreen = (next: PanelScreen) => {
    setPanel(next)
    if (next === 'sign-in' || next === 'register') {
      if (window.location.hash !== ACCOUNT_HASH[next]) window.location.hash = ACCOUNT_HASH[next]
    }
  }

  const goHome = () => {
    setPanel(null)
    window.history.pushState(null, '', window.location.pathname)
    window.scrollTo({ top: 0 })
  }

  // Signed in: send each person to the app for their role.
  const onSignedIn = (user: Account) => {
    setPanel(null)
    setLeaving(user)
    window.setTimeout(() => { window.location.href = siteHref(homeSiteFor(user.role)) }, 900)
  }

  // A brand-new install has no accounts yet: the first person sets it up as administrator.
  const screen: PanelScreen | null = panel && status.loaded && !status.hasUsers && (panel === 'sign-in' || panel === 'register') ? 'first-run' : panel
  const leavingOverlay = leaving && (
    <div className="leaving" role="status">
      <span className="leaving-spinner" />
      <p>Welcome, <b>{leaving.first_names}</b>. Opening {APP_NAME[homeSiteFor(leaving.role)]}…</p>
    </div>
  )

  if (screen) {
    return (
      <>
        <AccountPage screen={screen} onScreen={changeScreen} notice={notice} onNotice={setNotice} onSignedIn={onSignedIn} onHome={goHome} />
        {leavingOverlay}
      </>
    )
  }

  const user = status.user
  const recommended = user ? homeSiteFor(user.role) : null

  return (
    <div className="landing">
      <div className="bg-blobs" aria-hidden="true"><span className="blob blob-a" /><span className="blob blob-b" /><span className="blob blob-c" /></div>

      <header className="site-header">
        <a className="site-brand" href="#top" aria-label="TRAFFIX home"><BrandLogo /></a>
        <nav className="site-nav" aria-label="Sections">
          <a href="#apps">Apps</a>
          <a href="#how">How it works</a>
          <a href="#roles">Roles</a>
        </nav>
        <div className="site-actions">
          {user ? (
            <>
              <span className="signed-in-as"><Avatar initials={user.initials} size="sm" /><span>{user.first_names}</span></span>
              <a className="btn btn-primary" href={siteHref(recommended!)}>Open {APP_NAME[recommended!]}<Icon name="arrow" size={16} /></a>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => open('sign-in')}>Sign in</button>
              <button type="button" className="btn btn-primary" onClick={() => open('register')}>Join us</button>
            </>
          )}
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow"><span className="eyebrow-dot" />Traffic intelligence · Made for Harare and beyond</p>
            <h1>See every <span className="hl">intersection</span> clearly.</h1>
            <p className="lede">TRAFFIX turns intersection footage into evidence engineers can trust. Field teams record and count with <b>MONITOR</b>; engineers review, approve and improve with <b>ENGINEER</b>.</p>
            {user ? (
              <div className="welcome-card">
                <p>Welcome back, <b>{user.first_names}</b>. As {/^[aeiou]/i.test(user.role_label) ? 'an' : 'a'} {user.role_label.toLowerCase()}, you start in <b>{APP_NAME[recommended!]}</b>.</p>
                <div className="hero-cta">
                  <a className={`btn btn-primary btn-lg`} href={siteHref(recommended!)}>Continue to {APP_NAME[recommended!]}<Icon name="arrow" size={18} /></a>
                  <a className="btn btn-outline btn-lg" href={siteHref(recommended === 'monitor' ? 'engineer' : 'monitor')}>Open {APP_NAME[recommended === 'monitor' ? 'engineer' : 'monitor']}</a>
                </div>
              </div>
            ) : (
              <div className="hero-cta">
                <button type="button" className="btn btn-primary btn-lg" onClick={() => open('register')}>Join us<Icon name="arrow" size={18} /></button>
                <button type="button" className="btn btn-outline btn-lg" onClick={() => open('sign-in')}>Sign in</button>
              </div>
            )}
            <ul className="hero-points">
              <li><Icon name="check" size={16} />Counts by vehicle class, with confidence</li>
              <li><Icon name="check" size={16} />Every result shows who did the work</li>
              <li><Icon name="check" size={16} />Human-reviewed before anything is learned</li>
            </ul>
          </div>
          <IntersectionScene />
        </section>

        <section className="apps" id="apps">
          <div className="section-head" data-reveal>
            <p className="eyebrow">Two apps, one workflow</p>
            <h2>Built for the people on the kerb and the people at the desk.</h2>
          </div>
          <div className="app-cards">
            <article className="app-card app-card-monitor" data-reveal>
              <div className="app-card-shape" aria-hidden="true" />
              <span className="app-badge">MONITOR</span>
              <h3>Capture the street as it really is.</h3>
              <p>For field monitors. Set up a survey, film from a phone or upload a clip, and get road users counted by class on this device.</p>
              <ul>
                <li><Icon name="video" size={18} />Record or upload intersection footage</li>
                <li><Icon name="scan" size={18} />Detection and tracking by vehicle class</li>
                <li><Icon name="chart" size={18} />Arrivals over time and peak intervals</li>
              </ul>
              {user
                ? <a className="btn btn-monitor" href={siteHref('monitor')}>Open MONITOR<Icon name="arrow" size={16} /></a>
                : <button type="button" className="btn btn-monitor" onClick={() => open('register')}>Join as a field monitor<Icon name="arrow" size={16} /></button>}
            </article>
            <article className="app-card app-card-engineer" data-reveal>
              <div className="app-card-shape" aria-hidden="true" />
              <span className="app-badge">ENGINEER</span>
              <h3>Turn counts into decisions you can defend.</h3>
              <p>For engineers, reviewers and administrators. Review corrections, keep a clean learning dataset and manage who can do what.</p>
              <ul>
                <li><Icon name="shield" size={18} />Approve or reject field corrections</li>
                <li><Icon name="spark" size={18} />Export only human-approved examples</li>
                <li><Icon name="users" size={18} />Manage people, roles and resets</li>
              </ul>
              {user
                ? <a className="btn btn-engineer" href={siteHref('engineer')}>Open ENGINEER<Icon name="arrow" size={16} /></a>
                : <button type="button" className="btn btn-engineer" onClick={() => open('register')}>Join as an engineer or reviewer<Icon name="arrow" size={16} /></button>}
            </article>
          </div>
        </section>

        <section className="how" id="how">
          <div className="section-head" data-reveal>
            <p className="eyebrow">How it works</p>
            <h2>From footage to evidence in four steps.</h2>
          </div>
          <ol className="steps">
            {STEPS.map((step, index) => (
              <li key={step.title} data-reveal style={{ transitionDelay: `${index * 90}ms` }}>
                <span className="step-icon"><Icon name={step.icon} size={22} /></span>
                <span className="step-number">0{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="roles" id="roles">
          <div className="section-head" data-reveal>
            <p className="eyebrow">Choose your role when you join</p>
            <h2>Everyone lands where their work is.</h2>
            <p className="section-lede">Your role decides which app opens when you sign in. You can always switch from the top bar.</p>
          </div>
          <div className="role-grid">
            {ROLES.map((item, index) => {
              const site = homeSiteFor(item.role)
              return (
                <div key={item.role} className="role-card" data-reveal style={{ transitionDelay: `${index * 80}ms` }}>
                  <h3>{item.name}</h3>
                  <p>{item.text}</p>
                  <span className={`starts starts-${site}`}>Starts in {APP_NAME[site]}</span>
                </div>
              )
            })}
          </div>
        </section>

        <section className="cta-band" data-reveal>
          <div>
            <h2>Ready to see your intersection clearly?</h2>
            <p>Join in five short steps: your name, contact, role and password, then a quick review.</p>
          </div>
          {user
            ? <a className="btn btn-primary btn-lg" href={siteHref(recommended!)}>Continue to {APP_NAME[recommended!]}<Icon name="arrow" size={18} /></a>
            : <button type="button" className="btn btn-primary btn-lg" onClick={() => open('register')}>Join us<Icon name="arrow" size={18} /></button>}
        </section>
      </main>

      <footer className="site-footer">
        <span className="site-brand"><BrandLogo /></span>
        <span className="footer-note"><Icon name="lock" size={15} />{storageNotice()}</span>
        <span>© {YEAR} TRAFFIX · AI outputs require engineering review</span>
      </footer>

      {leavingOverlay}
      <div className="toast-region" aria-live="polite">{toast && <div className="toast"><Icon name="check" size={16} />{toast}</div>}</div>
    </div>
  )
}
