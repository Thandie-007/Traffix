import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import './App.css'

type Section = 'Overview' | 'Feedback review' | 'Knowledge base' | 'Evaluations' | 'Model registry'
type ReviewStatus = 'Needs review' | 'Approved' | 'Rejected'
type Feedback = {
  id: string
  title: string
  module: string
  intersection: string
  date: string
  confidence: number
  source: string
  original: string
  correction: string
  status: ReviewStatus
}

const STORAGE_KEY = 'traffix.learning.feedback.v1'

const starterFeedback: Feedback[] = [
  {
    id: 'FB-1048',
    title: 'Queue length overstated in peak traffic',
    module: 'MONITOR',
    intersection: 'Samora Machel Ave & Julius Nyerere Way',
    date: 'Today, 10:42',
    confidence: 68,
    source: 'Engineer correction',
    original: 'The northbound queue reached approximately 24 vehicles.',
    correction: 'The northbound queue reached approximately 18 vehicles. Six vehicles were in the adjacent service lane.',
    status: 'Needs review',
  },
  {
    id: 'FB-1047',
    title: 'Combi misclassified as a bus',
    module: 'MONITOR',
    intersection: 'Jason Moyo Ave & 7th Street',
    date: 'Today, 09:16',
    confidence: 74,
    source: 'Engineer correction',
    original: 'Vehicle class: bus',
    correction: 'Vehicle class: minibus / kombi',
    status: 'Needs review',
  },
  {
    id: 'FB-1042',
    title: 'Signal explanation needs evidence citation',
    module: 'TRAFFIX AI',
    intersection: 'Samora Machel Ave & Julius Nyerere Way',
    date: 'Yesterday, 16:08',
    confidence: 91,
    source: 'Report feedback',
    original: 'The current phasing is inefficient and should be changed.',
    correction: 'The observed northbound queue averaged 18 vehicles during the 16:00–17:00 survey. Review the signal plan and validate alternatives in SUMO before recommending a phase change.',
    status: 'Approved',
  },
  {
    id: 'FB-1038',
    title: 'Pedestrian counted twice at crossing',
    module: 'MONITOR',
    intersection: 'Nelson Mandela Ave & Angwa Street',
    date: 'Yesterday, 14:31',
    confidence: 62,
    source: 'Engineer correction',
    original: 'Pedestrian volume: 126 people',
    correction: 'Pedestrian volume: 119 people; seven detections were duplicate tracks.',
    status: 'Approved',
  },
  {
    id: 'FB-1031',
    title: 'Unsupported red-light violation claim',
    module: 'SAFETY',
    intersection: 'Not assigned',
    date: 'Dec 05, 11:24',
    confidence: 53,
    source: 'Safety review',
    original: 'Vehicle committed a red-light violation.',
    correction: 'Do not label as a violation: the signal aspect and stop line are not clearly visible in this clip.',
    status: 'Rejected',
  },
]

const sections: { name: Section; icon: string }[] = [
  { name: 'Overview', icon: 'grid' },
  { name: 'Feedback review', icon: 'inbox' },
  { name: 'Knowledge base', icon: 'book' },
  { name: 'Evaluations', icon: 'chart' },
  { name: 'Model registry', icon: 'layers' },
]

function appUrl(port: number): string {
  const url = new URL(window.location.href)
  url.port = String(port)
  url.pathname = '/'
  url.search = ''
  url.hash = ''
  return url.toString()
}

function readFeedback(): Feedback[] {
  const saved = window.localStorage.getItem(STORAGE_KEY)
  if (!saved) return starterFeedback
  try {
    const parsed: unknown = JSON.parse(saved)
    if (Array.isArray(parsed)) return parsed as Feedback[]
  } catch (error) {
    console.error('Could not read saved TRAFFIX feedback.', error)
  }
  return starterFeedback
}

function Icon({ name, size = 18 }: { name: string; size?: number }) {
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
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8m-8 4h8" /></>,
  }
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name] ?? paths.file}
    </svg>
  )
}

function App() {
  const [activeSection, setActiveSection] = useState<Section>('Overview')
  const [feedback, setFeedback] = useState<Feedback[]>(readFeedback)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'All feedback' | ReviewStatus>('All feedback')
  const [toast, setToast] = useState('')
  const [showAddForm, setShowAddForm] = useState(false)
  const [formTitle, setFormTitle] = useState('')
  const [formCorrection, setFormCorrection] = useState('')
  const [formOriginal, setFormOriginal] = useState('')
  const [formIntersection, setFormIntersection] = useState('')
  const [formModule, setFormModule] = useState('TRAFFIX AI')

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(feedback))
    } catch (error) {
      console.error('Could not persist TRAFFIX feedback.', error)
    }
  }, [feedback])

  // Pick up changes made in other tabs. Without this, a stale tab would
  // overwrite (and delete) another tab's submissions on its next save.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setFeedback(readFeedback())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const selectedFeedback = feedback.find((item) => item.id === selectedId) ?? null
  const filteredFeedback = useMemo(() => feedback.filter((item) => {
    const matchesStatus = filter === 'All feedback' || item.status === filter
    const query = search.trim().toLowerCase()
    const matchesSearch = !query || [item.title, item.id, item.intersection, item.module].some((value) => value.toLowerCase().includes(query))
    return matchesStatus && matchesSearch
  }), [feedback, filter, search])
  const pendingCount = feedback.filter((item) => item.status === 'Needs review').length
  const approvedCount = feedback.filter((item) => item.status === 'Approved').length
  const approvedShare = feedback.length ? Math.round((approvedCount / feedback.length) * 100) : 0

  function updateFeedback(id: string, updates: Partial<Feedback>) {
    setFeedback((items) => items.map((item) => item.id === id ? { ...item, ...updates } : item))
    setSelectedId(null)
    setToast(
      updates.status === 'Approved' ? 'Correction approved and added to the curated dataset.'
        : updates.status === 'Rejected' ? 'Feedback marked as rejected and excluded from training export.'
          : 'Correction saved. Status unchanged.',
    )
  }

  function addFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!formTitle.trim() || !formOriginal.trim() || !formCorrection.trim()) {
      setToast('Fill in what needs correcting, the original output and the corrected answer.')
      return
    }
    const newItem: Feedback = {
      id: `FB-${Date.now().toString().slice(-5)}`,
      title: formTitle.trim(),
      module: formModule,
      intersection: formIntersection.trim() || 'Intersection not specified',
      // Stored, so use a real timestamp ("Dec 10, 14:30"), not "Just now".
      date: new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Africa/Harare' }).format(new Date()),
      confidence: 0,
      source: 'Engineer submitted',
      original: formOriginal.trim(),
      correction: formCorrection.trim(),
      status: 'Needs review',
    }
    setFeedback((items) => [newItem, ...items])
    setShowAddForm(false)
    setFormTitle('')
    setFormCorrection('')
    setFormOriginal('')
    setFormIntersection('')
    setToast('Feedback submitted for review. It will not be used until approved.')
  }

  function exportApprovedDataset() {
    const examples = feedback
      .filter((item) => item.status === 'Approved')
      .map((item) => ({
        instruction: `Review this ${item.module} output for ${item.intersection}.`,
        evidence: { intersection: item.intersection, module: item.module, model_output: item.original },
        approved_response: item.correction,
        rules: ['Use evidence only', 'State uncertainty', 'Require engineering review for design or safety decisions'],
      }))
    const jsonl = examples.map((example) => JSON.stringify(example)).join('\n')
    const url = URL.createObjectURL(new Blob([jsonl], { type: 'application/x-ndjson' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'traffix-approved-feedback.jsonl'
    anchor.click()
    URL.revokeObjectURL(url)
    setToast(`${examples.length} approved examples exported. This prepares data; it does not train a model.`)
  }

  function renderContent() {
    if (activeSection === 'Feedback review') {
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
    if (activeSection === 'Knowledge base') return <KnowledgePage onNotice={setToast} />
    if (activeSection === 'Evaluations') return <EvaluationsPage onNotice={setToast} />
    if (activeSection === 'Model registry') return <RegistryPage />
    return (
      <OverviewPage
        feedback={feedback}
        pendingCount={pendingCount}
        approvedCount={approvedCount}
        approvedShare={approvedShare}
        onNavigate={setActiveSection}
        onReview={setSelectedId}
        onExport={exportApprovedDataset}
      />
    )
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setActiveSection('Overview') }}>
          <span className="brand-mark"><span /><span /><span /></span>
          <span className="brand-copy"><strong>TRAFFIX</strong><small>ENGINEERING INTELLIGENCE</small></span>
        </a>
        <div className="workspace-switcher">
          <span className="workspace-icon">H</span>
          <span className="workspace-name"><strong>Harare, Zimbabwe pilot</strong><small>Engineering workspace</small></span>
          <Icon name="down" size={15} />
        </div>
        <nav className="side-nav" aria-label="Main navigation">
          <span className="nav-section-label">LEARNING</span>
          {sections.slice(0, 2).map((section) => (
            <button key={section.name} title={section.name} aria-label={section.name} aria-current={activeSection === section.name ? 'page' : undefined} className={activeSection === section.name ? 'nav-item active' : 'nav-item'} onClick={() => setActiveSection(section.name)}>
              <Icon name={section.icon} />
              <span>{section.name}</span>
              {section.name === 'Feedback review' && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
            </button>
          ))}
          <span className="nav-section-label">GOVERNANCE</span>
          {sections.slice(2).map((section) => (
            <button key={section.name} title={section.name} aria-label={section.name} aria-current={activeSection === section.name ? 'page' : undefined} className={activeSection === section.name ? 'nav-item active' : 'nav-item'} onClick={() => setActiveSection(section.name)}>
              <Icon name={section.icon} />
              <span>{section.name}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-status">
          <span className="status-dot" />
          <span><strong>Demo workspace</strong><small>Changes saved in this browser</small></span>
        </div>
        <button className="profile-button">
          <span className="avatar">TM</span>
          <span className="profile-copy"><strong>Transport team</strong><small>Engineering reviewer</small></span>
          <Icon name="down" size={14} />
        </button>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <button onClick={() => setActiveSection('Overview')}>TRAFFIX</button>
            <Icon name="chevron" size={14} />
            <span>ENGINEER</span>
            <Icon name="chevron" size={14} />
            <strong aria-current="page">{activeSection}</strong>
          </nav>
          <div className="top-actions">
            <nav className="app-switcher" aria-label="TRAFFIX applications">
              <a href={appUrl(5173)}>MONITOR</a>
              <a href={appUrl(5174)} aria-current="page">ENGINEER</a>
            </nav>
            <span className="environment-tag"><span /> DEMO ENVIRONMENT</span>
            <button className="icon-button" aria-label="Notifications"><Icon name="bell" /></button>
            <span className="top-avatar">TM</span>
          </div>
        </header>
        <div className="page-content">{renderContent()}</div>
        <footer className="app-footer">
          <span>TRAFFIX Learning Console <span className="footer-dot">·</span> Demo data stored in this browser</span>
          <span>AI outputs require engineering review</span>
        </footer>
      </main>

      {selectedFeedback && (
        <ReviewModal
          item={selectedFeedback}
          onClose={() => setSelectedId(null)}
          onSave={(correction) => updateFeedback(selectedFeedback.id, { correction })}
          onApprove={(correction) => updateFeedback(selectedFeedback.id, { correction, status: 'Approved' })}
          onReject={() => updateFeedback(selectedFeedback.id, { status: 'Rejected' })}
        />
      )}
      {showAddForm && (
        <Modal title="Submit a correction" subtitle="New feedback stays out of the learning dataset until a reviewer approves it." onClose={() => setShowAddForm(false)}>
          <form className="feedback-form" onSubmit={addFeedback}>
            <label>What needs correcting?<input required value={formTitle} onChange={(event) => setFormTitle(event.target.value)} placeholder="e.g. Turning movement was misclassified" /></label>
            <div className="form-grid">
              <label>Module<select value={formModule} onChange={(event) => setFormModule(event.target.value)}><option>TRAFFIX AI</option><option>MONITOR</option><option>SIGNAL</option><option>SAFETY</option><option>SECURE</option></select></label>
              <label>Intersection<input value={formIntersection} onChange={(event) => setFormIntersection(event.target.value)} placeholder="Intersection name" /></label>
            </div>
            <label>Original output<textarea required value={formOriginal} onChange={(event) => setFormOriginal(event.target.value)} rows={3} placeholder="What did the system report?" /></label>
            <label>Corrected answer<textarea required value={formCorrection} onChange={(event) => setFormCorrection(event.target.value)} rows={4} placeholder="What should it have reported, and why?" /></label>
            <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => setShowAddForm(false)}>Cancel</button><button type="submit" className="button button-primary">Submit for review</button></div>
          </form>
        </Modal>
      )}
      {toast && <div className="toast" role="status"><Icon name="check" size={17} />{toast}</div>}
    </div>
  )
}

function PageHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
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
  return (
    <>
      <PageHeader eyebrow="MODEL IMPROVEMENT" title="Learning system" description="Improve TRAFFIX with reviewed corrections, trusted engineering knowledge and repeatable evaluations." actions={<button className="button button-primary" onClick={onExport}><Icon name="download" size={16} /> Export approved data</button>} />
      <div className="notice-banner"><span className="notice-icon"><Icon name="shield" size={18} /></span><span><strong>Human-reviewed learning only</strong><small>Corrections are not used automatically. Approve examples before exporting; model training and live LLM inference are not connected in this demo.</small></span><button aria-label="Open governance" onClick={() => onNavigate('Model registry')}><Icon name="chevron" size={17} /></button></div>

      <div className="metrics-grid">
        <MetricCard label="Awaiting review" value={pendingCount.toString().padStart(2, '0')} detail="Engineer approval needed" icon="inbox" tone="blue" onClick={() => onNavigate('Feedback review')} />
        <MetricCard label="Approved examples" value={approvedCount.toString().padStart(2, '0')} detail="Curated learning data" icon="check" tone="green" onClick={() => onNavigate('Feedback review')} />
        <MetricCard label="Evaluation pass rate" value="94.2%" detail="Across 48 test cases" icon="chart" tone="purple" onClick={() => onNavigate('Evaluations')} />
        <MetricCard label="Knowledge sources" value="12" detail="9 approved · 3 in review" icon="book" tone="orange" onClick={() => onNavigate('Knowledge base')} />
      </div>

      <div className="overview-grid">
        <section className="card learning-card">
          <div className="card-heading"><div><h2>Continuous improvement</h2><p>From field corrections to validated model updates</p></div><span className="tag tag-live"><span /> GOVERNED LOOP</span></div>
          <div className="learning-flow">
            {[
              { icon: 'inbox', title: 'Collect feedback', text: 'Capture corrections from engineers', status: '12 this week', tone: 'blue' },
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
        <section className="card mini-card"><div className="mini-title"><span className="mini-icon blue"><Icon name="chart" size={17} /></span><span><strong>Last evaluation</strong><small>Prompt and response quality · Dec 06, 2026</small></span></div><div className="mini-bottom"><span><strong className="score">94.2%</strong> passed · 2 regressions to review</span><button className="plain-link" onClick={() => onNavigate('Evaluations')}>Results <Icon name="arrow" size={14} /></button></div></section>
      </div>
    </>
  )
}

function MetricCard({ label, value, detail, icon, tone, onClick }: { label: string; value: string; detail: string; icon: string; tone: string; onClick?: () => void }) {
  const body = <><div className={`metric-icon ${tone}`}><Icon name={icon} size={18} /></div><div className="metric-label">{label}{onClick && <Icon name="arrow" size={13} />}</div><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></>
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
        <thead><tr><th>FEEDBACK</th><th>MODULE</th><th>INTERSECTION</th><th>CONFIDENCE</th><th>STATUS</th><th /></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.id} onClick={() => onReview(row.id)}>
            <td><div className="feedback-title"><span className={`feedback-indicator ${row.status === 'Approved' ? 'approved' : row.status === 'Rejected' ? 'rejected' : ''}`} /><span><strong>{row.title}</strong><small>{row.id} <i>·</i> {row.date}</small></span></div></td>
            <td><span className="module-badge">{row.module}</span></td>
            <td className="intersection-cell">{row.intersection}</td>
            <td><div className="confidence-cell"><span className="confidence-bar"><i style={{ width: `${row.confidence}%` }} /></span><small>{row.confidence ? `${row.confidence}%` : '—'}</small></div></td>
            <td><StatusBadge status={row.status} /></td>
            <td><button className="row-action" aria-label={`Review ${row.id}`} onClick={(event) => { event.stopPropagation(); onReview(row.id) }}><Icon name="chevron" size={16} /></button></td>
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

function ReviewModal({ item, onClose, onSave, onApprove, onReject }: {
  item: Feedback
  onClose: () => void
  onSave: (correction: string) => void
  onApprove: (correction: string) => void
  onReject: () => void
}) {
  const [correction, setCorrection] = useState(item.correction)
  const [showRejectConfirm, setShowRejectConfirm] = useState(false)
  return (
    <Modal title="Review correction" subtitle={`${item.id} · submitted by ${item.source.toLowerCase()}`} onClose={onClose}>
      <div className="review-context"><span className="module-badge">{item.module}</span><span><Icon name="file" size={14} />{item.intersection}</span><StatusBadge status={item.status} /></div>
      <div className="review-field"><span className="field-label">MODEL OUTPUT</span><p>{item.original}</p></div>
      <label className="correction-label"><span className="field-label">CORRECTED RESPONSE <span>· EDIT BEFORE APPROVING</span></span><textarea rows={5} value={correction} onChange={(event) => setCorrection(event.target.value)} /></label>
      <div className="review-guidance"><Icon name="alert" size={16} /><span>Approve only if this correction is supported by evidence and suitable as a future example. Avoid including private or identifying data.</span></div>
      {showRejectConfirm && <div className="reject-confirm"><span>Reject this example? It will be excluded from learning exports.</span><button className="plain-link danger-link" onClick={onReject}>Confirm rejection</button><button className="plain-link" onClick={() => setShowRejectConfirm(false)}>Keep reviewing</button></div>}
      <div className="modal-actions modal-actions-between"><button className="button button-danger-quiet" onClick={() => setShowRejectConfirm(true)}>Reject</button><div><button className="button button-quiet" onClick={() => onSave(correction)}>Save edit</button><button className="button button-primary" disabled={!correction.trim()} onClick={() => onApprove(correction)}><Icon name="check" size={16} /> Approve example</button></div></div>
    </Modal>
  )
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="modal" role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button></div>{children}</section></div>
}

function KnowledgePage({ onNotice }: { onNotice: (message: string) => void }) {
  const sources = [
    { name: 'Highway Capacity Manual — selected chapters', category: 'Engineering standard', jurisdiction: 'International', version: '6th edition', status: 'Approved', updated: 'Dec 02, 2026' },
    { name: 'Zimbabwe Road Traffic Act', category: 'Local regulation', jurisdiction: 'Zimbabwe', version: 'Consolidated copy', status: 'Approved', updated: 'Nov 28, 2026' },
    { name: 'Harare intersection survey guide', category: 'Project methodology', jurisdiction: 'Harare', version: 'v1.3', status: 'Approved', updated: 'Nov 20, 2026' },
    { name: 'TRAFFIX signal timing assumptions', category: 'Project document', jurisdiction: 'TRAFFIX pilot', version: 'Draft v0.4', status: 'In review', updated: 'Dec 06, 2026' },
    { name: 'Nelson Mandela Ave pilot report', category: 'Approved report', jurisdiction: 'Harare', version: 'v1.0', status: 'Approved', updated: 'Nov 14, 2026' },
  ]
  return (
    <>
      <PageHeader eyebrow="GROUNDED RESPONSES" title="Knowledge base" description="Govern the documents TRAFFIX may use to support engineering explanations and recommendations." actions={<button className="button button-primary" onClick={() => onNotice('Adding sources needs a document repository connected to the backend. This demo stores source metadata only.')}><Icon name="plus" size={16} /> Add source</button>} />
      <div className="notice-banner subtle-banner"><span className="notice-icon"><Icon name="book" size={18} /></span><span><strong>Source metadata only in this demo</strong><small>Document ingestion, retrieval and citations require a connected backend. Do not treat this list as live model context.</small></span></div>
      <div className="metrics-grid knowledge-metrics"><MetricCard label="Total sources" value="12" detail="Across 4 categories" icon="book" tone="blue" /><MetricCard label="Approved" value="09" detail="Available after backend integration" icon="check" tone="green" /><MetricCard label="In review" value="03" detail="Awaiting an owner’s approval" icon="clock" tone="orange" /><MetricCard label="Need review" value="01" detail="Source review date has passed" icon="alert" tone="purple" /></div>
      <section className="card source-card"><div className="card-heading"><div><h2>Registered sources</h2><p>Jurisdiction and approval status must be clear for every source</p></div><button className="plain-link">Source policy <Icon name="arrow" size={14} /></button></div><div className="table-wrap"><table className="source-table"><thead><tr><th>SOURCE</th><th>CATEGORY</th><th>JURISDICTION</th><th>VERSION</th><th>STATUS</th><th>LAST UPDATED</th></tr></thead><tbody>{sources.map((source) => <tr key={source.name}><td><div className="source-name"><span className="source-file"><Icon name="file" size={16} /></span><strong>{source.name}</strong></div></td><td>{source.category}</td><td>{source.jurisdiction}</td><td className="version-cell">{source.version}</td><td><span className={source.status === 'Approved' ? 'source-status source-approved' : 'source-status source-review'}><i />{source.status}</span></td><td>{source.updated}</td></tr>)}</tbody></table></div><div className="table-foot"><span>Showing 5 of 12 registered sources</span><span>Version and approval metadata required</span></div></section>
      <div className="knowledge-rules"><div className="rule-icon"><Icon name="shield" size={18} /></div><div><strong>Knowledge governance rules</strong><p>Only current, approved sources for the applicable jurisdiction should ground recommendations. Keep source versions and citations with every generated report.</p></div></div>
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
        <section className="card eval-score-card"><div className="card-heading"><div><h2>Current evaluation score</h2><p>Across 48 illustrative cases</p></div><span className="eval-trend"><Icon name="arrow" size={14} /> 2.4%</span></div><div className="large-score">94.2<span>%</span></div><div className="score-subtitle">Pass rate <span>·</span> illustrative benchmark</div><div className="score-bars"><span style={{ height: '34%' }} /><span style={{ height: '45%' }} /><span style={{ height: '42%' }} /><span style={{ height: '58%' }} /><span style={{ height: '52%' }} /><span style={{ height: '68%' }} /><span style={{ height: '63%' }} /><span style={{ height: '77%' }} /><span style={{ height: '70%' }} /><span style={{ height: '85%' }} /><span style={{ height: '80%' }} /><span style={{ height: '91%' }} /><span style={{ height: '87%' }} /><span style={{ height: '96%' }} /></div><div className="score-dates"><span>Nov 23</span><span>Dec 06</span></div></section>
        <section className="card eval-gates-card"><div className="card-heading"><div><h2>Release gates</h2><p>Required before a model update</p></div></div><div className="gate-row"><span className="gate-check"><Icon name="check" size={14} /></span><span><strong>Held-out evaluation suite</strong><small>Never used as training examples</small></span><span className="gate-state">Configured</span></div><div className="gate-row"><span className="gate-check"><Icon name="check" size={14} /></span><span><strong>Human reviewer sign-off</strong><small>Engineering lead approval required</small></span><span className="gate-state">Required</span></div><div className="gate-row"><span className="gate-pending"><Icon name="clock" size={14} /></span><span><strong>Shadow deployment</strong><small>Compare without changing live results</small></span><span className="gate-state muted">Not connected</span></div><div className="gate-row"><span className="gate-pending"><Icon name="clock" size={14} /></span><span><strong>Rollback procedure</strong><small>Restore last approved model version</small></span><span className="gate-state muted">Not connected</span></div></section>
      </div>
      <section className="card eval-table-card"><div className="card-heading"><div><h2>Recent evaluation runs</h2><p>Track quality by capability, not just one overall accuracy number</p></div><button className="plain-link">Export results <Icon name="download" size={14} /></button></div><div className="table-wrap"><table className="eval-table"><thead><tr><th>EVALUATION SUITE</th><th>CASES</th><th>PASS RATE</th><th>RESULT</th><th>RUN DATE</th><th /></tr></thead><tbody>{evaluations.map((evaluation) => <tr key={evaluation.name}><td><strong>{evaluation.name}</strong></td><td>{evaluation.suite}</td><td><strong>{evaluation.score}</strong></td><td><span className={evaluation.result === 'Passed' ? 'source-status source-approved' : 'source-status source-review'}><i />{evaluation.result}</span></td><td>{evaluation.date}</td><td><button className="row-action" aria-label={`View ${evaluation.name}`}><Icon name="chevron" size={16} /></button></td></tr>)}</tbody></table></div></section>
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
  settings: { confidence: number; target_fps: number; min_track_frames: number; image_size: number }
}

function VisionModelCard() {
  const [status, setStatus] = useState<VisionStatus | null>(null)
  const [state, setState] = useState<'loading' | 'loaded' | 'offline'>('loading')
  const fetchStatus = () => fetch('/api/models/vision')
    .then((response) => {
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
      <h2>Traffic vision model</h2>
      <p>YOLO object detection with {status?.tracker ?? 'ByteTrack'} tracking. Counts road users by class in uploaded survey footage.</p>
      <div className="model-version"><span>WEIGHTS</span><strong>{status?.model_file ?? 'Not installed'}</strong></div>
      {status && (
        <div className="model-settings-list">
          <span>Confidence ≥ {Math.round(status.settings.confidence * 100)}%</span>
          <span>{status.settings.target_fps} fps sampling</span>
          <span>Tracks ≥ {status.settings.min_track_frames} frames</span>
          <span>{status.settings.image_size}px input</span>
        </div>
      )}
      {state === 'offline' && <div className="model-guardrail warning"><Icon name="alert" size={15} /> Start the TRAFFIX API to read model status.</div>}
      {status && !status.ready && <div className="model-guardrail warning"><Icon name="alert" size={15} /> {status.problem}</div>}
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
