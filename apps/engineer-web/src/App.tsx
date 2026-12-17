import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { BrandMark, notifyUnauthorized, ProfileMenu, siteHref, type Account, useAuth, UsersAdmin } from '../../../shared/auth'
import { EngineeringWorkflow } from './Engineering'
import { KnowledgeBase } from './Knowledge'
import './App.css'

type Section = 'Overview' | 'Engineering workflow' | 'Feedback review' | 'Data Hub' | 'Knowledge base' | 'Evaluations' | 'Model registry' | 'Users'
type ReviewStatus = 'Needs review' | 'Approved' | 'Rejected'
type PersonRef = { id: string; display_name: string; initials: string } | null
type Feedback = {
  id: string
  title: string
  module: string
  intersection: string
  confidence: number
  source: string
  original: string
  correction: string
  status: ReviewStatus
  submitted_by: PersonRef
  reviewed_by: PersonRef
  reviewed_at: string | null
  created_at: string
  updated_at: string
}
type Toast = { message: string; tone: 'success' | 'error' }

const REVIEW_ROLES = new Set(['reviewer', 'engineer', 'admin'])

// `short` labels the tablet rail and phone bar; `primary` sections sit in the phone bar, the rest under More.
const sections: { name: Section; short: string; icon: string; slug: string; group: 'LEARNING' | 'GOVERNANCE' | 'ADMIN'; primary?: boolean }[] = [
  { name: 'Overview', short: 'Overview', icon: 'grid', slug: 'overview', group: 'LEARNING', primary: true },
  { name: 'Engineering workflow', short: 'Workflow', icon: 'layers', slug: 'engineering', group: 'LEARNING', primary: true },
  { name: 'Feedback review', short: 'Review', icon: 'inbox', slug: 'feedback', group: 'LEARNING', primary: true },
  { name: 'Data Hub', short: 'Data Hub', icon: 'file', slug: 'data-hub', group: 'LEARNING', primary: true },
  { name: 'Knowledge base', short: 'Knowledge', icon: 'book', slug: 'knowledge', group: 'GOVERNANCE' },
  { name: 'Evaluations', short: 'Evaluations', icon: 'chart', slug: 'evaluations', group: 'GOVERNANCE' },
  { name: 'Model registry', short: 'Models', icon: 'layers', slug: 'models', group: 'GOVERNANCE' },
  { name: 'Users', short: 'Users', icon: 'users', slug: 'users', group: 'ADMIN' },
]

function sectionFromHash(): Section {
  // Sub-pages such as #knowledge/source/<id> belong to their first segment.
  const slug = window.location.hash.replace('#', '').split('/')[0].toLowerCase()
  return sections.find((section) => section.slug === slug)?.name ?? 'Overview'
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' })
function formatDate(value: string): string {
  return dateFormat.format(new Date(value))
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    if (init?.signal?.aborted) throw new Error('The TRAFFIX API request timed out. Try again.')
    throw new Error('Cannot reach the TRAFFIX API. Check that the backend is running.')
  }
  if (response.status === 401) notifyUnauthorized()
  const payload = (await response.json().catch(() => null)) as { detail?: unknown } | null
  if (!response.ok) {
    const detail = payload?.detail
    if (Array.isArray(detail)) throw new Error((detail[0] as { msg?: string })?.msg ?? 'Check the form and try again.')
    throw new Error(typeof detail === 'string' ? detail : `Request failed (${response.status})`)
  }
  return payload as T
}

function downloadFile(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const EMPTY_FORM = { title: '', module: 'TRAFFIX AI', intersection: '', original: '', correction: '' }

function App() {
  const { user } = useAuth()
  const [activeSection, setActiveSection] = useState<Section>(sectionFromHash)
  const [feedback, setFeedback] = useState<Feedback[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'All feedback' | ReviewStatus>('All feedback')
  const [toast, setToast] = useState<Toast | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!moreOpen) return
    document.querySelector<HTMLElement>('#more-sheet a')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setMoreOpen(false)
      moreButtonRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moreOpen])
  const [showAddForm, setShowAddForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const feedbackLoadInProgress = useRef(false)

  const notify = useCallback((message: string, tone: Toast['tone'] = 'success') => setToast({ message, tone }), [])
  const isAdmin = user.role === 'admin'
  const visibleSections = sections.filter((section) => section.name !== 'Users' || isAdmin)
  // Someone who is not an administrator opening #users lands on Overview, not a blank page.
  const section = activeSection === 'Users' && !isAdmin ? 'Overview' : activeSection

  const load = useCallback(async () => {
    if (feedbackLoadInProgress.current) return
    feedbackLoadInProgress.current = true
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 15000)
    try {
      setFeedback(await api<Feedback[]>('/api/feedback', { signal: controller.signal }))
      setLoadError('')
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : 'Could not load feedback.')
    } finally {
      window.clearTimeout(timeout)
      feedbackLoadInProgress.current = false
      setLoaded(true)
    }
  }, [])

  // Shared with other people and tabs through the API, so refresh regularly.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    void load()
    const timer = window.setInterval(refresh, 10000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load])

  // Hash routing keeps the browser back button, refresh and shared links working.
  useEffect(() => {
    const onHash = () => setActiveSection(sectionFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.tone === 'error' ? 7000 : 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const navigate = (next: Section) => {
    window.location.hash = sections.find((item) => item.name === next)?.slug ?? 'overview'
    setActiveSection(next)
    setMoreOpen(false)
    window.scrollTo({ top: 0 })
  }

  const selectedFeedback = feedback.find((item) => item.id === selectedId) ?? null
  const filteredFeedback = useMemo(() => feedback.filter((item) => {
    const matchesStatus = filter === 'All feedback' || item.status === filter
    const query = search.trim().toLowerCase()
    const people = `${item.submitted_by?.display_name ?? ''} ${item.reviewed_by?.display_name ?? ''}`
    const matchesSearch = !query || [item.title, item.id, item.intersection, item.module, people].some((value) => value.toLowerCase().includes(query))
    return matchesStatus && matchesSearch
  }), [feedback, filter, search])
  const pendingCount = feedback.filter((item) => item.status === 'Needs review').length
  const approvedCount = feedback.filter((item) => item.status === 'Approved').length
  const approvedShare = feedback.length ? Math.round((approvedCount / feedback.length) * 100) : 0

  async function updateFeedback(id: string, updates: { correction?: string; status?: ReviewStatus }) {
    try {
      const updated = await api<Feedback>(`/api/feedback/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates) })
      setFeedback((items) => items.map((item) => item.id === id ? updated : item))
      setSelectedId(null)
      notify(
        updates.status === 'Approved' ? 'Correction approved and added to the curated dataset.'
          : updates.status === 'Rejected' ? 'Feedback rejected and excluded from training export.'
            : 'Correction saved. Status unchanged.',
      )
    } catch (caught) {
      notify(caught instanceof Error ? caught.message : 'That change did not save.', 'error')
    }
  }

  async function addFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.title.trim() || !form.original.trim() || !form.correction.trim()) {
      setFormError('Fill in what needs correcting, the original output and the corrected answer.')
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const created = await api<Feedback>('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      setFeedback((items) => [created, ...items])
      setShowAddForm(false)
      setForm(EMPTY_FORM)
      notify(`${created.id} submitted for review. It will not be used until a reviewer approves it.`)
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Could not submit the correction.')
    } finally {
      setBusy(false)
    }
  }

  function exportApprovedDataset() {
    const examples = feedback
      .filter((item) => item.status === 'Approved')
      .map((item) => ({
        instruction: `Review this ${item.module} output for ${item.intersection}.`,
        evidence: { intersection: item.intersection, module: item.module, model_output: item.original },
        approved_response: item.correction,
        reviewed_by: item.reviewed_by?.display_name ?? null,
        rules: ['Use evidence only', 'State uncertainty', 'Require engineering review for design or safety decisions'],
      }))
    if (!examples.length) {
      notify('There are no approved examples to export yet. Approve feedback first.', 'error')
      return
    }
    downloadFile('traffix-approved-feedback.jsonl', 'application/x-ndjson', examples.map((example) => JSON.stringify(example)).join('\n'))
    notify(`${examples.length} approved examples exported. This prepares data; it does not train a model.`)
  }

  function renderContent() {
    if (!loaded && (section === 'Overview' || section === 'Feedback review')) return <p className="loading-note" role="status">Loading feedback…</p>
    if (section === 'Engineering workflow') return <EngineeringWorkflow onNotice={(message, tone) => notify(message, tone)} />
    if (section === 'Feedback review') {
      return (
        <FeedbackPage
          feedback={filteredFeedback}
          search={search}
          filter={filter}
          onSearch={setSearch}
          onFilter={setFilter}
          onReview={setSelectedId}
          onAdd={() => setShowAddForm(true)}
          onExport={exportApprovedDataset}
          pendingCount={pendingCount}
          approvedCount={approvedCount}
        />
      )
    }
    if (section === 'Data Hub') return <DataHubPage onNotice={(message, tone) => notify(message, tone)} />
    if (section === 'Knowledge base') return <KnowledgeBase onNotice={(message, tone) => notify(message, tone)} />
    if (section === 'Evaluations') return <EvaluationsPage onNotice={(message) => notify(message)} />
    if (section === 'Model registry') return <RegistryPage />
    if (section === 'Users') {
      return <UsersAdmin onNotice={(message) => { notify(message); void load() }} renderHeader={(actions) => <PageHeader eyebrow="ADMINISTRATION" title="Users" description="Add people, set their roles and issue password reset codes. Everyone signs in with their own profile, so work is credited to the right person." actions={actions} />} />
    }
    return (
      <OverviewPage
        feedback={feedback}
        pendingCount={pendingCount}
        approvedCount={approvedCount}
        approvedShare={approvedShare}
        onNavigate={navigate}
        onReview={setSelectedId}
        onExport={exportApprovedDataset}
      />
    )
  }

  const navButton = (item: (typeof sections)[number]) => (
    <a key={item.name} aria-label={item.name === 'Feedback review' && pendingCount ? `Feedback review, ${pendingCount} awaiting` : item.name} title={item.name} href={`#${item.slug}`} aria-current={section === item.name ? 'page' : undefined} className={section === item.name ? 'nav-item active' : 'nav-item'} onClick={(event) => { event.preventDefault(); navigate(item.name) }}>
      <Icon name={item.icon} />
      <span className="nav-full">{item.name}</span>
      <span className="nav-short" aria-hidden="true">{item.short}</span>
      {item.name === 'Feedback review' && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
    </a>
  )
  const moreSections = visibleSections.filter((item) => !item.primary)
  const moreActive = moreSections.some((item) => item.name === section)

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="TRAFFIX ENGINEER home" onClick={(event) => { event.preventDefault(); navigate('Overview') }}>
          <BrandMark />
          <span className="brand-copy"><strong>TRAFFIX</strong><small>Engineering intelligence</small></span>
        </a>
        <div className="workspace-switcher" aria-label="Workspace">
          <span className="workspace-icon">H</span>
          <span className="workspace-name"><strong>Harare, Zimbabwe pilot</strong><small>Engineering workspace</small></span>
        </div>
        <nav className="side-nav" aria-label="Main navigation">
          {(['LEARNING', 'GOVERNANCE', 'ADMIN'] as const).map((group) => {
            const items = visibleSections.filter((item) => item.group === group)
            return items.length ? <div key={group} className="nav-group"><span className="nav-section-label">{group}</span>{items.map(navButton)}</div> : null
          })}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-status">
          <span className="status-dot" />
          <span><strong>Local system</strong><small>Data stays on this device</small></span>
        </div>
      </aside>

      <nav className="mobile-nav" aria-label="Main navigation">
        {visibleSections.filter((item) => item.primary).map(navButton)}
        <button ref={moreButtonRef} type="button" className={`nav-item more-button${moreActive ? ' active' : ''}`} aria-expanded={moreOpen} aria-controls="more-sheet" onClick={() => setMoreOpen((open) => !open)}>
          <Icon name="more" />
          <span className="nav-short">More</span>
        </button>
      </nav>
      {moreOpen && (
        <div className="more-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="more-sheet" id="more-sheet" role="dialog" aria-label="More sections" onClick={(event) => event.stopPropagation()}>
            <p className="more-title">More sections</p>
            {moreSections.map((item) => (
              <a key={item.name} href={`#${item.slug}`} aria-current={section === item.name ? 'page' : undefined} className={section === item.name ? 'more-item active' : 'more-item'} onClick={(event) => { event.preventDefault(); navigate(item.name) }}>
                <Icon name={item.icon} /><span>{item.name}</span>
              </a>
            ))}
            <a className="more-item more-app" href={siteHref('monitor')}><Icon name="arrow" /><span>Open MONITOR</span></a>
          </div>
        </div>
      )}

      <main className="main-panel">
        <header className="topbar">
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <a href="#overview" onClick={(event) => { event.preventDefault(); navigate('Overview') }}>TRAFFIX</a>
            <Icon name="chevron" size={14} />
            <span>ENGINEER</span>
            <Icon name="chevron" size={14} />
            <strong aria-current="page">{section}</strong>
          </nav>
          <div className="top-actions">
            <nav className="app-switcher" aria-label="TRAFFIX applications">
              <a href={siteHref('monitor')}>MONITOR</a>
              <a href={siteHref('engineer')} aria-current="page">ENGINEER</a>
            </nav>
            <ProfileMenu onManageUsers={() => navigate('Users')} onNotice={(message) => { notify(message); void load() }} />
          </div>
        </header>
        {loadError && <div className="load-error" role="alert"><Icon name="alert" size={16} /><span>{loadError}</span><button className="button button-secondary" onClick={() => void load()}>Try again</button></div>}
        <div className="page-content">{renderContent()}</div>
        <footer className="app-footer">
          <span>TRAFFIX ENGINEER <span className="footer-dot">·</span> Data stays on this device</span>
          <span>AI outputs require engineering review</span>
        </footer>
      </main>

      {selectedFeedback && (
        <ReviewModal
          item={selectedFeedback}
          user={user}
          onClose={() => setSelectedId(null)}
          onSave={(correction) => void updateFeedback(selectedFeedback.id, { correction })}
          onApprove={(correction) => void updateFeedback(selectedFeedback.id, { correction, status: 'Approved' })}
          onReject={() => void updateFeedback(selectedFeedback.id, { status: 'Rejected' })}
        />
      )}
      {showAddForm && (
        <Modal title="Submit a correction" subtitle="New feedback stays out of the learning dataset until a reviewer approves it." onClose={() => setShowAddForm(false)}>
          <form className="feedback-form" onSubmit={(event) => void addFeedback(event)} noValidate>
            <label>What needs correcting?<input autoFocus value={form.title} maxLength={160} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Turning movement was misclassified" /></label>
            <div className="form-grid">
              <label>Module<select value={form.module} onChange={(event) => setForm({ ...form, module: event.target.value })}><option>TRAFFIX AI</option><option>MONITOR</option><option>SIGNAL</option><option>SAFETY</option><option>SECURE</option></select></label>
              <label>Intersection <span className="optional">optional</span><input value={form.intersection} maxLength={160} onChange={(event) => setForm({ ...form, intersection: event.target.value })} placeholder="e.g. Samora Machel Ave & Second St" /></label>
            </div>
            <label>Original output<textarea value={form.original} onChange={(event) => setForm({ ...form, original: event.target.value })} rows={3} placeholder="What did the system report?" /></label>
            <label>Corrected answer<textarea value={form.correction} onChange={(event) => setForm({ ...form, correction: event.target.value })} rows={4} placeholder="What should it have reported, and why?" /></label>
            <p className="form-note">Submitted as <b>{user.display_name}</b>. A different reviewer must approve it.</p>
            {formError && <p className="form-error" role="alert"><Icon name="alert" size={15} />{formError}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setShowAddForm(false)}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button></div>
          </form>
        </Modal>
      )}
      <div className="toast-region" aria-live="polite">
        {toast && <div className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}><Icon name={toast.tone === 'error' ? 'alert' : 'check'} size={17} /><span>{toast.message}</span><button type="button" aria-label="Dismiss" onClick={() => setToast(null)}><Icon name="close" size={14} /></button></div>}
      </div>
    </div>
  )
}

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    inbox: <><path d="M4 4h16v16H4z" /><path d="M4 13h4l2 3h4l2-3h4" /><path d="M9 8h6" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h8M8 10h8" /></>,
    chart: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 5-6" /><path d="M16 7h3v3" /></>,
    layers: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    down: <path d="m7 10 5 5 5-5" />,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    arrow: <><path d="M7 17 17 7M7 7h10v10" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M5 17v4h14v-4" /></>,
    shield: <><path d="M12 3 4.5 6v5.5c0 4.5 3.2 7.7 7.5 9.5 4.3-1.8 7.5-5 7.5-9.5V6z" /><path d="m9 12 2 2 4-4" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    alert: <><path d="M12 3 2.8 20h18.4z" /><path d="M12 9v4m0 3h.01" /></>,
    users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" /></>,
    more: <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-9h.01" /></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8m-8 4h8" /></>,
  }
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name] ?? paths.file}
    </svg>
  )
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>
      {actions && <div className="header-actions">{actions}</div>}
    </div>
  )
}

function OverviewPage({ feedback, pendingCount, approvedCount, approvedShare, onNavigate, onReview, onExport }: {
  feedback: Feedback[]
  pendingCount: number
  approvedCount: number
  approvedShare: number
  onNavigate: (section: Section) => void
  onReview: (id: string) => void
  onExport: () => void
}) {
  const recent = feedback.slice(0, 4)
  const [knowledge, setKnowledge] = useState<{ total: number; approved: number; in_review: number } | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch('/api/knowledge/sources')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { summary?: { total: number; approved: number; in_review: number } } | null) => { if (!cancelled) setKnowledge(data?.summary ?? null) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return (
    <>
      <PageHeader eyebrow="MODEL IMPROVEMENT" title="Learning system" description="Improve TRAFFIX with reviewed corrections, trusted engineering knowledge and repeatable evaluations." actions={<button className="button button-primary" onClick={onExport}><Icon name="download" size={16} /> Export approved data</button>} />
      <div className="notice-banner"><span className="notice-icon"><Icon name="shield" size={18} /></span><span><strong>Human-reviewed learning only</strong><small>Corrections are not used automatically. Approve examples before exporting; model training and live AI responses are not connected yet.</small></span><button aria-label="Open governance" onClick={() => onNavigate('Model registry')}><Icon name="chevron" size={17} /></button></div>

      <div className="metrics-grid">
        <MetricCard label="Awaiting review" value={pendingCount.toString().padStart(2, '0')} detail="Engineer approval needed" icon="inbox" tone="blue" onClick={() => onNavigate('Feedback review')} />
        <MetricCard label="Approved examples" value={approvedCount.toString().padStart(2, '0')} detail="Curated learning data" icon="check" tone="green" onClick={() => onNavigate('Feedback review')} />
        <MetricCard label="Evaluation pass rate" value="94.2%" detail="Illustrative · runner not connected" icon="chart" tone="purple" sample onClick={() => onNavigate('Evaluations')} />
        <MetricCard label="Knowledge sources" value={knowledge ? String(knowledge.total).padStart(2, '0') : '—'} detail={knowledge ? `${knowledge.approved} approved · ${knowledge.in_review} in review` : 'Loading…'} icon="book" tone="orange" onClick={() => onNavigate('Knowledge base')} />
      </div>

      <div className="overview-grid">
        <section className="card learning-card">
          <div className="card-heading"><div><h2>Continuous improvement</h2><p>From field corrections to validated model updates</p></div><span className="tag tag-live"><span /> GOVERNED LOOP</span></div>
          <div className="learning-flow">
            {[
              { icon: 'inbox', title: 'Collect feedback', text: 'Capture corrections from engineers', status: `${feedback.length} submitted`, tone: 'blue' },
              { icon: 'shield', title: 'Review & approve', text: 'Require expert sign-off before use', status: `${pendingCount} pending`, tone: 'orange' },
              { icon: 'file', title: 'Curate dataset', text: 'Export approved examples as JSONL', status: `${approvedCount} approved`, tone: 'purple' },
              { icon: 'chart', title: 'Evaluate update', text: 'Compare against a held-out test set', status: 'Ready to run', tone: 'green' },
            ].map((step, index) => (
              <div className="flow-item" key={step.title}>
                <span className={`flow-icon ${step.tone}`}><Icon name={step.icon} size={17} /></span>
                <span className="flow-copy"><strong>{step.title}</strong><small>{step.text}</small><em>{step.status}</em></span>
                {index < 3 && <span className="flow-line" />}
              </div>
            ))}
          </div>
          <div className="card-footnote"><Icon name="alert" size={15} /> Export prepares a dataset; it does not fine-tune or deploy a model.</div>
        </section>

        <section className="card readiness-card">
          <div className="card-heading"><div><h2>Training readiness</h2><p>Approved examples by source</p></div><button className="plain-link" onClick={() => onNavigate('Feedback review')}>View feedback <Icon name="arrow" size={14} /></button></div>
          <div className="readiness-number"><strong>{approvedShare}%</strong><span>of submitted feedback approved</span></div>
          <div className="progress-track"><span style={{ width: `${approvedShare}%` }} /></div>
          <div className="readiness-legend"><span><i className="legend-dot green-dot" />Approved <strong>{approvedCount}</strong></span><span><i className="legend-dot orange-dot" />Awaiting review <strong>{pendingCount}</strong></span></div>
          <div className="readiness-divider" />
          <div className="quality-note"><span className="quality-icon"><Icon name="shield" size={16} /></span><span><strong>Quality gate enabled</strong><small>Rejected or unreviewed feedback is excluded from dataset export.</small></span></div>
        </section>
      </div>

      <section className="card recent-card">
        <div className="card-heading"><div><h2>Recent feedback</h2><p>Review corrections before they can improve future responses</p></div><button className="plain-link" onClick={() => onNavigate('Feedback review')}>All feedback <Icon name="arrow" size={14} /></button></div>
        <FeedbackTable rows={recent} onReview={onReview} compact />
      </section>

      <div className="bottom-grid">
        <section className="card mini-card"><div className="mini-title"><span className="mini-icon purple"><Icon name="book" size={17} /></span><span><strong>Knowledge base</strong><small>9 approved sources available for retrieval</small></span></div><div className="mini-bottom"><span>Manuals, local standards, approved reports</span><button className="plain-link" onClick={() => onNavigate('Knowledge base')}>Manage <Icon name="arrow" size={14} /></button></div></section>
        <section className="card mini-card"><div className="mini-title"><span className="mini-icon blue"><Icon name="chart" size={17} /></span><span><strong>Last evaluation <span className="sample-tag">Sample</span></strong><small>Illustrative result · evaluation runner not connected</small></span></div><div className="mini-bottom"><span><strong className="score">94.2%</strong> passed · 2 regressions to review</span><button className="plain-link" onClick={() => onNavigate('Evaluations')}>Results <Icon name="arrow" size={14} /></button></div></section>
      </div>
    </>
  )
}

/** `sample` marks figures that are illustrative, not measured by this install. */
export function MetricCard({ label, value, detail, icon, tone, onClick, sample }: { label: string; value: string; detail: string; icon: string; tone: string; onClick?: () => void; sample?: boolean }) {
  const body = <><div className={`metric-icon ${tone}`}><Icon name={icon} size={18} /></div><div className="metric-label"><span>{label}{sample && <span className="sample-tag">Sample</span>}</span>{onClick && <Icon name="arrow" size={13} />}</div><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></>
  return onClick ? <button className="card metric-card" onClick={onClick}>{body}</button> : <div className="card metric-card static-metric">{body}</div>
}

function FeedbackPage({ feedback, search, filter, onSearch, onFilter, onReview, onAdd, onExport, pendingCount, approvedCount }: {
  feedback: Feedback[]
  search: string
  filter: 'All feedback' | ReviewStatus
  onSearch: (value: string) => void
  onFilter: (value: 'All feedback' | ReviewStatus) => void
  onReview: (id: string) => void
  onAdd: () => void
  onExport: () => void
  pendingCount: number
  approvedCount: number
}) {
  const [page, setPage] = useState(1)
  const pageSize = 5
  const pageCount = Math.max(1, Math.ceil(feedback.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageFeedback = feedback.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const firstItem = feedback.length ? (currentPage - 1) * pageSize + 1 : 0
  const lastItem = Math.min(currentPage * pageSize, feedback.length)

  return (
    <>
      <PageHeader eyebrow="HUMAN-IN-THE-LOOP" title="Feedback review" description="Inspect model corrections and approve only high-quality examples for future learning." actions={<><button className="button button-secondary" onClick={onExport}><Icon name="download" size={16} /> Export approved</button><button className="button button-primary" onClick={onAdd}><Icon name="plus" size={16} /> Submit correction</button></>} />
      <div className="review-summary"><div className="summary-pill"><span className="summary-mark orange"><Icon name="clock" size={15} /></span><span><strong>{pendingCount}</strong> awaiting review</span></div><span className="summary-separator" /><div className="summary-pill"><span className="summary-mark green"><Icon name="check" size={15} /></span><span><strong>{approvedCount}</strong> approved for export</span></div><div className="summary-hint"><Icon name="shield" size={15} /> Human approval is required before data export.</div></div>
      <section className="card feedback-list-card">
        <div className="list-toolbar"><div className="filter-tabs">{(['All feedback', 'Needs review', 'Approved', 'Rejected'] as const).map((tab) => <button key={tab} onClick={() => { setPage(1); onFilter(tab) }} className={filter === tab ? 'filter-tab selected' : 'filter-tab'}>{tab}{tab === 'Needs review' && pendingCount > 0 && <span>{pendingCount}</span>}</button>)}</div><label className="search-field"><Icon name="search" size={16} /><input value={search} onChange={(event) => { setPage(1); onSearch(event.target.value) }} placeholder="Search feedback" /></label></div>
        <FeedbackTable rows={pageFeedback} onReview={onReview} />
        {feedback.length === 0 && <div className="empty-state"><span className="empty-icon"><Icon name="search" size={20} /></span><strong>No feedback found</strong><span>Try a different search or status filter.</span></div>}
        <div className="table-foot">
          <span>Showing {firstItem}–{lastItem} of {feedback.length} feedback items</span>
          <PaginationControls page={currentPage} pageCount={pageCount} onPageChange={setPage} />
          <span><Icon name="shield" size={14} /> Only approved examples appear in training exports</span>
        </div>
      </section>
    </>
  )
}

function PaginationControls({ page, pageCount, onPageChange }: { page: number; pageCount: number; onPageChange: (page: number) => void }) {
  if (pageCount <= 1) return null
  return (
    <nav className="pagination" aria-label="Pagination">
      <button aria-label="Previous page" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Previous</button>
      <span>Page <strong>{page}</strong> of {pageCount}</span>
      <button aria-label="Next page" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>Next</button>
    </nav>
  )
}

function FeedbackTable({ rows, onReview, compact = false }: { rows: Feedback[]; onReview: (id: string) => void; compact?: boolean }) {
  return (
    <div className={compact ? 'table-wrap compact-table' : 'table-wrap'}>
      <table className="feedback-table">
        <thead><tr><th>FEEDBACK</th><th>MODULE</th><th>INTERSECTION</th><th>SUBMITTED BY</th><th>STATUS</th><th><span className="sr-only">Open</span></th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.id} onClick={() => onReview(row.id)}>
            <td><div className="feedback-title"><span className={`feedback-indicator ${row.status === 'Approved' ? 'approved' : row.status === 'Rejected' ? 'rejected' : ''}`} /><span><button type="button" className="row-link" aria-label={`Review ${row.id}: ${row.title}`} onClick={(event) => { event.stopPropagation(); onReview(row.id) }}><strong>{row.title}</strong></button><small>{row.id} <i>·</i> {formatDate(row.created_at)}</small></span></div></td>
            <td><span className="module-badge">{row.module}</span></td>
            <td className="intersection-cell">{row.intersection}</td>
            <td className="person-cell">{row.submitted_by?.display_name ?? 'Unassigned'}</td>
            <td><StatusBadge status={row.status} />{row.reviewed_by && <small className="reviewed-by">by {row.reviewed_by.display_name}</small>}</td>
            <td><button className="row-action" tabIndex={-1} aria-hidden="true" onClick={(event) => { event.stopPropagation(); onReview(row.id) }}><Icon name="chevron" size={16} /></button></td>
          </tr>
        ))}</tbody>
      </table>
      {compact && rows.length === 0 && <div className="empty-state compact-empty">No feedback submitted yet.</div>}
    </div>
  )
}

function StatusBadge({ status }: { status: ReviewStatus }) {
  const className = status === 'Approved' ? 'status-badge approved-badge' : status === 'Rejected' ? 'status-badge rejected-badge' : 'status-badge pending-badge'
  return <span className={className}><i />{status}</span>
}

function ReviewModal({ item, user, onClose, onSave, onApprove, onReject }: {
  item: Feedback
  user: Account
  onClose: () => void
  onSave: (correction: string) => void
  onApprove: (correction: string) => void
  onReject: () => void
}) {
  const [correction, setCorrection] = useState(item.correction)
  const [showRejectConfirm, setShowRejectConfirm] = useState(false)
  const canReview = REVIEW_ROLES.has(user.role)
  const ownWork = item.submitted_by?.id === user.id && user.role !== 'admin'
  const blocked = !canReview ? `Only reviewers, engineers and administrators can approve or reject feedback. You are signed in as ${user.role_label.toLowerCase()}.` : ownWork ? 'You submitted this correction, so a different reviewer must approve or reject it.' : ''
  return (
    <Modal title="Review correction" subtitle={`${item.id} · ${item.source}`} onClose={onClose}>
      <div className="review-context"><span className="module-badge">{item.module}</span><span><Icon name="file" size={14} />{item.intersection}</span><StatusBadge status={item.status} /></div>
      <dl className="review-people"><div><dt>Submitted by</dt><dd>{item.submitted_by?.display_name ?? 'Unassigned'} · {formatDate(item.created_at)}</dd></div><div><dt>Reviewed by</dt><dd>{item.reviewed_by ? `${item.reviewed_by.display_name}${item.reviewed_at ? ` · ${formatDate(item.reviewed_at)}` : ''}` : 'Not reviewed yet'}</dd></div></dl>
      <div className="review-field"><span className="field-label">MODEL OUTPUT</span><p>{item.original}</p></div>
      <label className="correction-label"><span className="field-label">CORRECTED RESPONSE <span>· EDIT BEFORE APPROVING</span></span><textarea rows={5} value={correction} onChange={(event) => setCorrection(event.target.value)} /></label>
      <div className="review-guidance"><Icon name="alert" size={16} /><span>Approve only if this correction is supported by evidence and suitable as a future example. Avoid including private or identifying data.</span></div>
      {blocked && <div className="review-blocked" role="note"><Icon name="shield" size={16} /><span>{blocked}</span></div>}
      {showRejectConfirm && <div className="reject-confirm"><span>Reject this example? It will be excluded from learning exports.</span><button className="plain-link danger-link" onClick={onReject}>Confirm rejection</button><button className="plain-link" onClick={() => setShowRejectConfirm(false)}>Keep reviewing</button></div>}
      <div className="modal-actions modal-actions-between"><button className="button button-danger-quiet" disabled={Boolean(blocked)} onClick={() => setShowRejectConfirm(true)}>Reject</button><div><button className="button button-quiet" disabled={!correction.trim() || correction.trim() === item.correction} onClick={() => onSave(correction)}>Save edit</button><button className="button button-primary" disabled={!correction.trim() || Boolean(blocked)} onClick={() => onApprove(correction)}><Icon name="check" size={16} /> Approve example</button></div></div>
    </Modal>
  )
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    // Move focus into the dialog, keep Tab inside it, and give focus back on close.
    const opener = document.activeElement as HTMLElement | null
    const focusable = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ?? [])
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? focusable().find((element) => !element.closest('.modal-heading')) ?? focusable()[0]
    first?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { closeRef.current(); return }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items.length) return
      const [start, end] = [items[0], items[items.length - 1]]
      if (event.shiftKey && document.activeElement === start) { event.preventDefault(); end.focus() }
      else if (!event.shiftKey && document.activeElement === end) { event.preventDefault(); start.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); opener?.focus?.() }
  }, [])
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section ref={ref} className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button></div>{children}</section></div>
}

type DataHubSnapshot = {
  sources: { id: string; name: string; domain: string; source_type: string; jurisdiction: string; created_by: { display_name: string } | null }[]
  datasets: { id: string; name: string; domain: string; status: string; created_by: { display_name: string } | null }[]
  assets: { id: string; dataset_id: string; filename: string; asset_type: string; size_bytes: number; sha256: string; created_by: { display_name: string } | null }[]
  quality_checks: { id: string; dataset_id: string; check_type: string; status: string }[]
}

function DataHubPage({ onNotice }: { onNotice: (message: string, tone?: 'success' | 'error') => void }) {
  const [snapshot, setSnapshot] = useState<DataHubSnapshot | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState('')
  const [domain, setDomain] = useState<'engineering' | 'project' | 'local'>('engineering')
  const [sourceType, setSourceType] = useState('technical_standard')
  const [jurisdiction, setJurisdiction] = useState('Zimbabwe')
  const [datasetId, setDatasetId] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const load = useCallback(async () => {
    try {
      setSnapshot(await api<DataHubSnapshot>('/api/intelligence/data'))
      setLoadError('')
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : 'Could not load the Data Hub.')
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!title.trim() || !file) {
      onNotice('Add a title and choose a file.')
      return
    }
    setBusy(true)
    const form = new FormData()
    form.set('title', title.trim())
    form.set('domain', domain)
    form.set('source_type', sourceType)
    form.set('jurisdiction', jurisdiction)
    if (datasetId) form.set('dataset_id', datasetId)
    form.set('file', file)
    try {
      await api('/api/intelligence/data/upload', { method: 'POST', body: form })
      setTitle('')
      setFile(null)
      await load()
      onNotice('Learning data uploaded. A quality check is pending review.')
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'Could not upload learning data.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const pendingChecks = snapshot?.quality_checks.filter((check) => check.status === 'pending').length ?? 0
  return (
    <>
      <PageHeader eyebrow="INTELLIGENCE FOUNDATION" title="Data Hub" description="Register learning sources, upload evidence and keep datasets versioned before they enter a learning pipeline." />
      <div className="notice-banner subtle-banner"><span className="notice-icon"><Icon name="shield" size={18} /></span><span><strong>Controlled ingestion</strong><small>Uploads are stored locally and enter the quality queue. They do not change production knowledge or models.</small></span></div>
      {loadError && <div className="review-blocked" role="alert"><Icon name="alert" size={16} /><span>{loadError}</span></div>}
      <div className="metrics-grid knowledge-metrics">
        <MetricCard label="Sources" value={String(snapshot?.sources.length ?? 0).padStart(2, '0')} detail="Registered learning sources" icon="book" tone="blue" />
        <MetricCard label="Datasets" value={String(snapshot?.datasets.length ?? 0).padStart(2, '0')} detail="Engineering, project and local" icon="file" tone="green" />
        <MetricCard label="Assets" value={String(snapshot?.assets.length ?? 0).padStart(2, '0')} detail="Stored evidence files" icon="download" tone="purple" />
        <MetricCard label="Pending checks" value={String(pendingChecks).padStart(2, '0')} detail="Awaiting reviewer verification" icon="clock" tone="orange" />
      </div>
      <div className="overview-grid">
        <section className="card">
          <div className="card-heading"><div><h2>Upload learning data</h2><p>Documents, traffic recordings and local observations</p></div></div>
          <form className="feedback-form" onSubmit={upload}>
            <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Example: Road Design Manual" /></label>
            <div className="form-grid">
              <label>Knowledge domain<select value={domain} onChange={(event) => setDomain(event.target.value as typeof domain)}><option value="engineering">Engineering knowledge</option><option value="project">Project knowledge</option><option value="local">Local knowledge</option></select></label>
              <label>Source type<input value={sourceType} onChange={(event) => setSourceType(event.target.value)} placeholder="technical_standard" /></label>
            </div>
            <div className="form-grid">
              <label>Jurisdiction<input value={jurisdiction} onChange={(event) => setJurisdiction(event.target.value)} placeholder="Zimbabwe" /></label>
              <label>Dataset<select value={datasetId} onChange={(event) => setDatasetId(event.target.value)}><option value="">Create a new dataset</option>{snapshot?.datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.name}</option>)}</select></label>
            </div>
            <label>File<input type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
            <div className="modal-actions"><button className="button button-primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload to Data Hub'}</button></div>
          </form>
        </section>
        <section className="card">
          <div className="card-heading"><div><h2>Registered datasets</h2><p>Draft datasets are not production knowledge</p></div></div>
          <div className="table-wrap"><table className="feedback-table"><thead><tr><th>DATASET</th><th>DOMAIN</th><th>STATUS</th></tr></thead><tbody>{snapshot?.datasets.map((dataset) => <tr key={dataset.id}><td><strong>{dataset.name}</strong></td><td>{dataset.domain}</td><td><span className="status-badge pending-badge"><i />{dataset.status}</span></td></tr>)}</tbody></table></div>
          {!snapshot?.datasets.length && <div className="empty-state"><span className="empty-icon"><Icon name="file" size={20} /></span><strong>No datasets yet</strong><span>Upload a file to create the first dataset.</span></div>}
        </section>
      </div>
      <section className="card recent-card">
        <div className="card-heading"><div><h2>Stored assets</h2><p>File names and hashes are retained; storage paths stay private</p></div></div>
        <div className="table-wrap"><table className="feedback-table"><thead><tr><th>FILE</th><th>TYPE</th><th>SIZE</th><th>SHA-256</th><th>QUALITY</th></tr></thead><tbody>{snapshot?.assets.map((asset) => {
          const check = snapshot.quality_checks.find((item) => item.dataset_id === asset.dataset_id)
          return <tr key={asset.id}><td><strong>{asset.filename}</strong><small className="reviewed-by">{asset.created_by?.display_name ?? 'Unassigned'}</small></td><td>{asset.asset_type}</td><td>{Math.max(1, Math.round(asset.size_bytes / 1024))} KB</td><td><code>{asset.sha256.slice(0, 12)}…</code></td><td><span className={`status-badge ${check?.status === 'passed' ? 'approved-badge' : check?.status === 'failed' ? 'rejected-badge' : 'pending-badge'}`}><i />{check?.status ?? 'pending'}</span></td></tr>
        })}</tbody></table></div>
        {!snapshot?.assets.length && <div className="empty-state"><span className="empty-icon"><Icon name="download" size={20} /></span><strong>No learning assets yet</strong><span>Upload a supported document or recording.</span></div>}
      </section>
    </>
  )
}

function EvaluationsPage({ onNotice }: { onNotice: (message: string) => void }) {
  const evaluations = [
    { name: 'Intersection report: evidence citations', suite: 'TRAFFIX AI · 18 cases', result: 'Passed', score: '100%', date: 'Dec 06, 2026' },
    { name: 'Queue estimates: field comparison', suite: 'MONITOR · 12 cases', result: 'Needs review', score: '91.7%', date: 'Dec 06, 2026' },
    { name: 'Signal alternative explanations', suite: 'SIGNAL · 10 cases', result: 'Passed', score: '90.0%', date: 'Dec 05, 2026' },
    { name: 'Unsupported safety claims', suite: 'SAFETY · 8 cases', result: 'Needs review', score: '87.5%', date: 'Dec 05, 2026' },
  ]
  return (
    <>
      <PageHeader eyebrow="QUALITY GATES" title="Evaluations" description="Check model behaviour against a held-out test set before any update is considered for release." actions={<button className="button button-primary" onClick={() => onNotice('The evaluation runner is not connected yet. Add the evaluation service before running models.')}><Icon name="chart" size={16} /> Run evaluation</button>} />
      <div className="notice-banner subtle-banner"><span className="notice-icon"><Icon name="alert" size={18} /></span><span><strong>Evaluation results are illustrative demo data</strong><small>The evaluation runner is not connected. Keep held-out cases separate from training examples to detect regressions.</small></span></div>
      <div className="eval-overview-grid">
        <section className="card eval-score-card"><div className="card-heading"><div><h2>Current evaluation score <span className="sample-tag">Sample</span></h2><p>Across 48 illustrative cases</p></div><span className="eval-trend"><Icon name="arrow" size={14} /> 2.4%</span></div><div className="large-score">94.2<span>%</span></div><div className="score-subtitle">Pass rate <span>·</span> illustrative benchmark</div><div className="score-bars"><span style={{ height: '34%' }} /><span style={{ height: '45%' }} /><span style={{ height: '42%' }} /><span style={{ height: '58%' }} /><span style={{ height: '52%' }} /><span style={{ height: '68%' }} /><span style={{ height: '63%' }} /><span style={{ height: '77%' }} /><span style={{ height: '70%' }} /><span style={{ height: '85%' }} /><span style={{ height: '80%' }} /><span style={{ height: '91%' }} /><span style={{ height: '87%' }} /><span style={{ height: '96%' }} /></div><div className="score-dates"><span>Nov 23</span><span>Dec 06</span></div></section>
        <section className="card eval-gates-card"><div className="card-heading"><div><h2>Release gates</h2><p>Required before a model update</p></div></div><div className="gate-row"><span className="gate-check"><Icon name="check" size={14} /></span><span><strong>Held-out evaluation suite</strong><small>Never used as training examples</small></span><span className="gate-state">Configured</span></div><div className="gate-row"><span className="gate-check"><Icon name="check" size={14} /></span><span><strong>Human reviewer sign-off</strong><small>Engineering lead approval required</small></span><span className="gate-state">Required</span></div><div className="gate-row"><span className="gate-pending"><Icon name="clock" size={14} /></span><span><strong>Shadow deployment</strong><small>Compare without changing live results</small></span><span className="gate-state muted">Not connected</span></div><div className="gate-row"><span className="gate-pending"><Icon name="clock" size={14} /></span><span><strong>Rollback procedure</strong><small>Restore last approved model version</small></span><span className="gate-state muted">Not connected</span></div></section>
      </div>
      <section className="card eval-table-card"><div className="card-heading"><div><h2>Recent evaluation runs <span className="sample-tag">Sample</span></h2><p>Track quality by capability, not just one overall accuracy number</p></div><button className="plain-link" onClick={() => { downloadFile('traffix-evaluation-runs-SAMPLE.csv', 'text/csv', ['Evaluation suite,Cases,Pass rate,Result,Run date', ...evaluations.map((row) => [row.name, row.suite, row.score, row.result, row.date].map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))].join('\n')); onNotice('Evaluation runs exported as CSV.') }}>Export results <Icon name="download" size={14} /></button></div><div className="table-wrap"><table className="eval-table"><thead><tr><th>EVALUATION SUITE</th><th>CASES</th><th>PASS RATE</th><th>RESULT</th><th>RUN DATE</th></tr></thead><tbody>{evaluations.map((evaluation) => <tr key={evaluation.name}><td><strong>{evaluation.name}</strong></td><td>{evaluation.suite}</td><td><strong>{evaluation.score}</strong></td><td><span className={evaluation.result === 'Passed' ? 'source-status source-approved' : 'source-status source-review'}><i />{evaluation.result}</span></td><td>{evaluation.date}</td></tr>)}</tbody></table></div></section>
    </>
  )
}

type VisionStatus = {
  ready: boolean
  problem: string | null
  model_file: string | null
  model_size_bytes: number | null
  model_source: string
  dependencies: Record<string, boolean>
  tracker: string
  settings: { confidence: number; target_fps: number; min_track_frames: number; image_size: number | 'auto' }
}

function VisionModelCard() {
  const [status, setStatus] = useState<VisionStatus | null>(null)
  const [state, setState] = useState<'loading' | 'loaded' | 'offline'>('loading')
  const fetchStatus = () => fetch('/api/models/vision')
    .then((response) => {
      if (response.status === 401) notifyUnauthorized()
      if (!response.ok) throw new Error(String(response.status))
      return response.json() as Promise<VisionStatus>
    })
    .then((data) => { setStatus(data); setState('loaded') })
    .catch(() => setState('offline'))
  const load = () => {
    setState('loading')
    void fetchStatus()
  }
  useEffect(() => { void fetchStatus() }, [])
  const ready = state === 'loaded' && status?.ready
  return (
    <section className="card model-card live-model-card">
      <div className="model-card-head">
        <span className="model-symbol"><Icon name="layers" size={19} /></span>
        <span className={`model-state ${ready ? 'ready-state' : 'experimental-state'}`}><i />{state === 'loading' ? 'Checking…' : state === 'offline' ? 'API offline' : ready ? 'Ready' : 'Setup needed'}</span>
      </div>
      <div className="model-module">MONITOR · LIVE STATUS</div>
      <h2>Traffic video analysis</h2>
      <p>Detects and tracks road users in survey footage and counts them by class, on this computer.</p>
      <div className="model-version"><span>INSTALLED</span><strong>{state !== 'loaded' ? '—' : status?.ready ? 'Yes' : 'Not yet'}</strong></div>
      {status && (
        <div className="model-settings-list">
          <span>Confidence ≥ {Math.round(status.settings.confidence * 100)}%</span>
          <span>{status.settings.target_fps} fps sampling</span>
          <span>Tracks ≥ {status.settings.min_track_frames} frames</span>
          <span>{status.settings.image_size === 'auto' ? 'Auto input size' : `${status.settings.image_size}px input`}</span>
        </div>
      )}
      {state === 'offline' && <div className="model-guardrail warning"><Icon name="alert" size={15} /> Start the TRAFFIX API to read this status.</div>}
      {status && !status.ready && <div className="model-guardrail warning"><Icon name="alert" size={15} /> Not installed on this computer yet. Setup steps are in the README under “Video analysis”.</div>}
      {ready && <div className="model-guardrail"><Icon name="shield" size={15} /> Outputs are tracked objects, not validated counts</div>}
      <button className="plain-link refresh-link" onClick={load}>Check again <Icon name="arrow" size={14} /></button>
    </section>
  )
}

function RegistryPage() {
  const models = [
    { name: 'Engineering assistant', module: 'TRAFFIX AI', version: 'Not built yet', state: 'Planned', updated: '—', description: 'Retrieval-grounded report explanations' },
    { name: 'Signal optimiser', module: 'SIGNAL', version: 'Not built yet', state: 'Planned', updated: '—', description: 'Offline signal timing alternatives' },
  ]
  return (
    <>
      <PageHeader eyebrow="MODEL GOVERNANCE" title="Model registry" description="Track model versions, intended use and approval state. No model is deployed from this console." />
      <div className="notice-banner"><span className="notice-icon"><Icon name="shield" size={18} /></span><span><strong>Safe-by-default deployment</strong><small>TRAFFIX AI supports engineering review; it does not replace professional judgement or control live roadside equipment.</small></span></div>
      <div className="registry-grid"><VisionModelCard />{models.map((model) => <section className="card model-card" key={model.name}><div className="model-card-head"><span className="model-symbol"><Icon name="layers" size={19} /></span><span className={`model-state ${model.state === 'Planned' ? 'planned-state' : 'experimental-state'}`}><i />{model.state}</span></div><div className="model-module">{model.module}</div><h2>{model.name}</h2><p>{model.description}</p><div className="model-version"><span>VERSION</span><strong>{model.version}</strong></div><div className="model-meta"><span>Last updated</span><span>{model.updated}</span></div><div className="model-guardrail"><Icon name="shield" size={15} /> Not implemented; shown for planning only</div></section>)}</div>
      <section className="card governance-card"><div className="card-heading"><div><h2>Governance checklist</h2><p>Conditions that must be met before using model outputs operationally</p></div></div><div className="governance-grid"><div><Icon name="check" size={16} /><span><strong>Human review required</strong><small>Engineering decisions require qualified approval.</small></span></div><div><Icon name="check" size={16} /><span><strong>Versioned input data</strong><small>Retain source, period, model version and uncertainty.</small></span></div><div><Icon name="check" size={16} /><span><strong>Privacy-aware processing</strong><small>Minimise personal data; avoid face recognition.</small></span></div><div><Icon name="clock" size={16} /><span><strong>Deployment and rollback</strong><small>Connect a controlled release process before deployment.</small></span></div></div></section>
    </>
  )
}

export default App
