import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { notifyUnauthorized, useAuth } from '../../../shared/auth'
import { Icon, MetricCard, PageHeader } from './App'
import './Knowledge.css'

type Notice = (message: string, tone?: 'success' | 'error') => void
type PersonRef = { id: string; display_name: string } | null
type Authority = 'regulation' | 'local_method' | 'standard' | 'project_report'
type Specificity = 'international' | 'national' | 'regional' | 'city' | 'site'
type SourceStatus = 'draft' | 'in_review' | 'approved' | 'retired'
type ConflictState = 'needs_decision' | 'reopened' | 'escalate' | 'request_update' | 'watch' | 'resolved'
type NextStep = 'apply' | 'request_update' | 'escalate'

type Source = {
  id: string
  title: string
  authority: Authority
  authority_label: string
  category: string
  jurisdiction: string
  specificity: Specificity
  version: string
  effective_date: string | null
  review_due: string | null
  status: SourceStatus
  summary: string
  content?: string
  citation: string
  is_example: boolean
  review_overdue: boolean
  created_by: PersonRef
  approved_by: PersonRef
  approved_at: string | null
  created_at: string
  updated_at: string
  provision_count?: number
  open_conflicts?: number
}
type Provision = { id: string; topic: string; topic_label: string; value: string; statement: string; section: string }
type Position = {
  provision_id: string
  value: string
  statement: string
  section: string
  eligible: boolean
  rank: number | null
  source: Pick<Source, 'id' | 'title' | 'authority' | 'authority_label' | 'jurisdiction' | 'specificity' | 'version' | 'effective_date' | 'status'>
}
type Decision = { id: string; chosen_provision_id: string | null; next_step: NextStep; reason: string; decided_by: PersonRef; decided_at: string; current?: boolean }
type Conflict = {
  topic: string
  topic_label: string
  state: ConflictState
  suggested_provision_id: string | null
  suggestion_reason: string | null
  tie: boolean
  applied_provision_id: string | null
  positions: Position[]
  decision: Decision | null
  history?: Decision[]
}
type Listing = {
  sources: Source[]
  summary: { total: number; approved: number; in_review: number; review_overdue: number; categories: number; open_conflicts: number }
}
type Rules = { rules: string[]; authority: { key: Authority; label: string; rank: number }[] }

const REVIEW_ROLES = new Set(['reviewer', 'engineer', 'admin'])
const AUTHORITIES: { key: Authority; label: string; hint: string }[] = [
  { key: 'regulation', label: 'Law and regulation', hint: 'Acts, statutory instruments, by-laws' },
  { key: 'local_method', label: 'Approved local method', hint: 'City or project methods approved for use' },
  { key: 'standard', label: 'Engineering standard', hint: 'International or national manuals' },
  { key: 'project_report', label: 'Project report', hint: 'Reports and working documents' },
]
const SPECIFICITY: { key: Specificity; label: string }[] = [
  { key: 'site', label: 'Site (one intersection or corridor)' },
  { key: 'city', label: 'City' },
  { key: 'regional', label: 'Province or region' },
  { key: 'national', label: 'National' },
  { key: 'international', label: 'International' },
]
const STATUS_LABEL: Record<SourceStatus, string> = { draft: 'Draft', in_review: 'In review', approved: 'Approved', retired: 'Retired' }
const STATE_LABEL: Record<ConflictState, string> = {
  needs_decision: 'Needs a decision',
  reopened: 'Reopened by new input',
  escalate: 'Escalated',
  request_update: 'Update requested',
  watch: 'Watching',
  resolved: 'Resolved',
}
const STATE_HELP: Record<ConflictState, string> = {
  needs_decision: 'Approved sources disagree. Confirm which one applies, or choose another next step.',
  reopened: 'Sources changed after the last decision, so it no longer covers them. Decide again.',
  escalate: 'Sent to a senior engineer. Record their decision here when it is made.',
  request_update: 'The owner of a source was asked to update it. Decide again once it changes.',
  watch: 'Approved sources agree, but a draft or source in review says something different. Nothing to decide until it is approved.',
  resolved: 'A person confirmed which source applies to the sources listed here.',
}
const NEXT_STEPS: { key: NextStep; label: string; detail: string }[] = [
  { key: 'apply', label: 'Apply the selected source', detail: 'Use its value wherever TRAFFIX refers to this topic.' },
  { key: 'request_update', label: 'Ask a source owner to update', detail: 'Keep the question open until the source changes.' },
  { key: 'escalate', label: 'Escalate to a senior engineer', detail: 'Keep the question open for someone with more authority.' },
]

async function kbApi<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new Error('Cannot reach the TRAFFIX API. Check that the backend is running.')
  }
  if (response.status === 401) notifyUnauthorized()
  if (response.status === 204) return undefined as T
  const payload = (await response.json().catch(() => null)) as { detail?: unknown } | null
  if (!response.ok) {
    const detail = payload?.detail
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: string; loc?: (string | number)[] }
      const field = first?.loc?.slice(1).join(' ')
      throw new Error(`${field ? `${field}: ` : ''}${first?.msg ?? 'Check the form and try again.'}`)
    }
    throw new Error(typeof detail === 'string' ? detail : `Request failed (${response.status})`)
  }
  return payload as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const dateOnly = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Harare' })
function formatDay(value: string | null | undefined): string {
  if (!value) return '—'
  return dateOnly.format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value))
}

/** The part of the hash after "knowledge/", e.g. "source/<id>". */
function useKnowledgeRoute(): [string[], (path: string) => void] {
  const read = () => window.location.hash.replace(/^#/, '').split('/').slice(1).filter(Boolean).map(decodeURIComponent)
  const [parts, setParts] = useState<string[]>(read)
  useEffect(() => {
    const onHash = () => setParts(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const go = useCallback((path: string) => {
    window.location.hash = path ? `knowledge/${path}` : 'knowledge'
    window.scrollTo({ top: 0 })
  }, [])
  return [parts, go]
}

function StatusPill({ status }: { status: SourceStatus }) {
  return <span className={`kb-pill kb-status-${status}`}><i />{STATUS_LABEL[status]}</span>
}

function StatePill({ state }: { state: ConflictState }) {
  return <span className={`kb-pill kb-state-${state}`}><i />{STATE_LABEL[state]}</span>
}

function BackLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" className="kb-back" onClick={onClick}><Icon name="chevron" size={14} />{children}</button>
}

function Loading() {
  return <p className="loading-note" role="status">Loading…</p>
}

function ErrorNote({ message }: { message: string }) {
  return <div className="kb-banner kb-banner-error" role="alert"><Icon name="alert" size={16} /><span>{message}</span></div>
}

export function KnowledgeBase({ onNotice }: { onNotice: Notice }) {
  const [parts, go] = useKnowledgeRoute()
  if (parts[0] === 'new') return <NewSourcePage go={go} onNotice={onNotice} />
  if (parts[0] === 'source' && parts[1]) return <SourcePage key={parts[1]} id={parts[1]} go={go} onNotice={onNotice} />
  if (parts[0] === 'conflict' && parts[1]) return <ConflictPage key={parts[1]} topic={parts[1]} go={go} onNotice={onNotice} />
  return <KnowledgeHome go={go} onNotice={onNotice} />
}

// ------------------------------------------------------------------ home

function KnowledgeHome({ go, onNotice }: { go: (path: string) => void; onNotice: Notice }) {
  const { user } = useAuth()
  const [listing, setListing] = useState<Listing | null>(null)
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [rules, setRules] = useState<Rules | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [nextListing, nextConflicts, nextRules] = await Promise.all([
        kbApi<Listing>('/api/knowledge/sources'),
        kbApi<Conflict[]>('/api/knowledge/conflicts'),
        kbApi<Rules>('/api/knowledge/precedence'),
      ])
      setListing(nextListing)
      setConflicts(nextConflicts)
      setRules(nextRules)
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load the knowledge base.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  async function loadExamples() {
    setBusy(true)
    try {
      const result = await kbApi<{ loaded: number; open_conflicts: number }>('/api/knowledge/examples', { method: 'POST' })
      onNotice(`${result.loaded} example sources added. ${result.open_conflicts} disagreement needs a decision.`)
      await load()
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'Could not add the examples.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const summary = listing?.summary
  const openConflicts = conflicts.filter((c) => c.state !== 'resolved')
  const needsPerson = conflicts.filter((c) => c.state === 'needs_decision' || c.state === 'reopened')

  return (
    <>
      <PageHeader
        eyebrow="GROUNDED RESPONSES"
        title="Knowledge base"
        description="Govern the documents TRAFFIX may use to support engineering explanations and recommendations."
        actions={<button className="button button-primary" onClick={() => go('new')}><Icon name="plus" size={16} /> Add source</button>}
      />
      {error && <ErrorNote message={error} />}
      {!listing && !error && <Loading />}
      {listing && (
        <>
          {needsPerson.length > 0 && (
            <div className="kb-banner kb-banner-warning" role="status">
              <Icon name="alert" size={16} />
              <span><b>{needsPerson.length === 1 ? 'Sources disagree on 1 topic.' : `Sources disagree on ${needsPerson.length} topics.`}</b> TRAFFIX has suggested which should apply, but a reviewer must confirm before it is used.</span>
              <button type="button" className="button button-secondary" onClick={() => go(`conflict/${encodeURIComponent(needsPerson[0].topic)}`)}>Review now</button>
            </div>
          )}

          <div className="metrics-grid knowledge-metrics">
            <MetricCard label="Total sources" value={String(summary?.total ?? 0)} detail={`Across ${summary?.categories ?? 0} authority levels`} icon="book" tone="blue" />
            <MetricCard label="Approved" value={String(summary?.approved ?? 0)} detail="Can be used to ground answers" icon="check" tone="green" />
            <MetricCard label="In review" value={String(summary?.in_review ?? 0)} detail="Drafts and sources awaiting approval" icon="clock" tone="orange" />
            <MetricCard label="Decisions needed" value={String(summary?.open_conflicts ?? 0)} detail={summary?.review_overdue ? `${summary.review_overdue} source past its review date` : 'Where approved sources disagree'} icon="alert" tone="purple" />
          </div>

          {openConflicts.length > 0 && (
            <section className="card kb-card">
              <div className="card-heading"><div><h2>Where sources disagree</h2><p>Ranked by your precedence rules. Select a topic to see every position in full and record what happens next.</p></div></div>
              <ul className="kb-conflict-list">
                {openConflicts.map((conflict) => {
                  const suggested = conflict.positions.find((p) => p.provision_id === conflict.suggested_provision_id)
                  return (
                    <li key={conflict.topic}>
                      <button type="button" onClick={() => go(`conflict/${encodeURIComponent(conflict.topic)}`)}>
                        <span className="kb-conflict-main">
                          <strong>{conflict.topic_label}</strong>
                          <small>{conflict.positions.map((p) => `${p.value} (${p.source.title})`).join(' · ')}</small>
                        </span>
                        <span className="kb-conflict-suggestion">
                          {conflict.tie ? 'No suggestion: tie' : suggested ? <>Suggested: <b>{suggested.value}</b></> : 'Nothing to apply yet'}
                        </span>
                        <StatePill state={conflict.state} />
                        <Icon name="chevron" size={16} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <section className="card source-card">
            <div className="card-heading">
              <div><h2>Registered sources</h2><p>Jurisdiction and approval status must be clear for every source</p></div>
              <button className="plain-link" onClick={() => { const element = document.getElementById('source-policy'); element?.scrollIntoView({ behavior: 'smooth', block: 'center' }); element?.focus({ preventScroll: true }) }}>Precedence rules <Icon name="down" size={14} /></button>
            </div>
            {listing.sources.length === 0 ? (
              <div className="empty-state kb-empty">
                <span className="empty-icon"><Icon name="book" /></span>
                <strong>No sources yet</strong>
                <span>Add the documents TRAFFIX may rely on, with the specific values each one states.</span>
                <div className="kb-empty-actions">
                  <button className="button button-primary" onClick={() => go('new')}><Icon name="plus" size={15} /> Add source</button>
                  {user.role === 'admin' && <button className="button button-secondary" disabled={busy} onClick={() => void loadExamples()}>Load example sources</button>}
                </div>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="source-table kb-source-table">
                  <thead><tr><th>SOURCE</th><th>AUTHORITY</th><th>JURISDICTION</th><th>VERSION</th><th>STATUS</th><th>LAST UPDATED</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {listing.sources.map((source) => (
                      <tr key={source.id}>
                        <td>
                          <a className="source-name kb-source-link" href={`#knowledge/source/${source.id}`} onClick={(event) => { event.preventDefault(); go(`source/${source.id}`) }}>
                            <span className="source-file"><Icon name="file" size={16} /></span>
                            <span><strong>{source.title}</strong>{(source.open_conflicts ?? 0) > 0 && <small className="kb-flag"><Icon name="alert" size={12} /> {source.open_conflicts} disagreement{source.open_conflicts === 1 ? '' : 's'}</small>}{source.is_example && <small className="kb-example">Example</small>}</span>
                          </a>
                        </td>
                        <td>{source.authority_label}</td>
                        <td>{source.jurisdiction || '—'}<small className="kb-sub">{source.specificity}</small></td>
                        <td className="version-cell">{source.version || '—'}</td>
                        <td><StatusPill status={source.status} />{source.review_overdue && <small className="kb-flag">Review overdue</small>}</td>
                        <td>{formatDay(source.updated_at)}</td>
                        <td><button type="button" className="button button-secondary kb-view" onClick={() => go(`source/${source.id}`)}>View <Icon name="chevron" size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="table-foot"><span>Showing {listing.sources.length} registered source{listing.sources.length === 1 ? '' : 's'}</span><span>Version and approval metadata required</span></div>
          </section>

          <div className="knowledge-rules kb-rules" id="source-policy" tabIndex={-1}>
            <div className="rule-icon"><Icon name="shield" size={18} /></div>
            <div>
              <strong>Precedence rules</strong>
              <p>When sources disagree, TRAFFIX ranks them in this order and suggests the highest. A reviewer always confirms.</p>
              <ol className="kb-rank-list">{rules?.authority.map((item) => <li key={item.key}><b>{item.rank}</b>{item.label}</li>)}</ol>
              <ul className="kb-rule-list">{rules?.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul>
            </div>
          </div>
        </>
      )}
    </>
  )
}

// ----------------------------------------------------------- source page

function SourcePage({ id, go, onNotice }: { id: string; go: (path: string) => void; onNotice: Notice }) {
  const { user } = useAuth()
  const [data, setData] = useState<{ source: Source; provisions: Provision[]; conflicts: Conflict[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState({ topic_label: '', value: '', section: '', statement: '' })

  const load = useCallback(async () => {
    try {
      setData(await kbApi(`/api/knowledge/sources/${encodeURIComponent(id)}`))
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load this source.')
    }
  }, [id])
  useEffect(() => { void load() }, [load])

  const reviewer = REVIEW_ROLES.has(user.role)
  const own = data?.source.created_by?.id === user.id
  const canEdit = reviewer || own

  async function setStatus(status: SourceStatus) {
    setBusy(true)
    try {
      const result = await kbApi<{ affected_conflicts: Conflict[] }>(`/api/knowledge/sources/${encodeURIComponent(id)}`, json('PATCH', { status }))
      const raised = result.affected_conflicts.filter((c) => c.state === 'needs_decision' || c.state === 'reopened').length
      onNotice(raised ? `${STATUS_LABEL[status]}. This source now disagrees with others on ${raised} topic${raised === 1 ? '' : 's'}; decide what takes precedence.` : `Source marked ${STATUS_LABEL[status].toLowerCase()}.`)
      await load()
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'That change did not save.', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function addProvision(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await kbApi<{ affected_conflicts: Conflict[] }>(`/api/knowledge/sources/${encodeURIComponent(id)}/provisions`, json('POST', [draft]))
      setDraft({ topic_label: '', value: '', section: '', statement: '' })
      onNotice(result.affected_conflicts.length ? 'Provision added. It disagrees with another source; see below.' : 'Provision added.')
      await load()
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'Could not add the provision.', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeProvision(provisionId: string) {
    setBusy(true)
    try {
      await kbApi(`/api/knowledge/provisions/${encodeURIComponent(provisionId)}`, { method: 'DELETE' })
      onNotice('Provision removed.')
      await load()
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'Could not remove the provision.', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <><BackLink onClick={() => go('')}>Knowledge base</BackLink><ErrorNote message={error} /></>
  if (!data) return <Loading />
  const { source, provisions, conflicts } = data
  const open = conflicts.filter((c) => c.state === 'needs_decision' || c.state === 'reopened')

  return (
    <article className="kb-page">
      <BackLink onClick={() => go('')}>Knowledge base</BackLink>
      <PageHeader
        eyebrow={source.authority_label.toUpperCase()}
        title={source.title}
        description={source.summary || 'No summary recorded.'}
        actions={
          <div className="kb-actions">
            {reviewer && source.status !== 'approved' && source.status !== 'retired' && (
              <button className="button button-primary" disabled={busy || (own && user.role !== 'admin')} title={own && user.role !== 'admin' ? 'Another reviewer must approve a source you added' : undefined} onClick={() => void setStatus('approved')}><Icon name="check" size={15} /> Approve</button>
            )}
            {canEdit && source.status === 'draft' && <button className="button button-secondary" disabled={busy} onClick={() => void setStatus('in_review')}>Send for review</button>}
            {reviewer && source.status === 'retired' && <button className="button button-secondary" disabled={busy} onClick={() => void setStatus('in_review')}>Restore for review</button>}
            {reviewer && source.status !== 'retired' && <button className="button button-danger-quiet" disabled={busy} onClick={() => void setStatus('retired')}>Retire</button>}
          </div>
        }
      />

      {source.is_example && <div className="kb-banner"><Icon name="info" size={16} /><span>This is an <b>example source</b> created by TRAFFIX for demonstration. Replace it with the approved document before relying on it.</span></div>}
      {open.length > 0 && (
        <div className="kb-banner kb-banner-warning" role="status">
          <Icon name="alert" size={16} />
          <span><b>This source disagrees with other sources on {open.length} topic{open.length === 1 ? '' : 's'}.</b> Decide which takes precedence before TRAFFIX uses it.</span>
          <button type="button" className="button button-secondary" onClick={() => go(`conflict/${encodeURIComponent(open[0].topic)}`)}>Decide</button>
        </div>
      )}

      <section className="card kb-meta">
        <dl>
          <div><dt>Status</dt><dd><StatusPill status={source.status} />{source.review_overdue && <small className="kb-flag">Review overdue</small>}</dd></div>
          <div><dt>Authority</dt><dd>{source.authority_label}</dd></div>
          <div><dt>Jurisdiction</dt><dd>{source.jurisdiction || '—'} <small className="kb-sub">{source.specificity}</small></dd></div>
          <div><dt>Version</dt><dd>{source.version || '—'}</dd></div>
          <div><dt>Effective</dt><dd>{formatDay(source.effective_date)}</dd></div>
          <div><dt>Review due</dt><dd>{formatDay(source.review_due)}</dd></div>
          <div><dt>Added by</dt><dd>{source.created_by?.display_name ?? '—'} · {formatDay(source.created_at)}</dd></div>
          <div><dt>Approved by</dt><dd>{source.approved_by ? `${source.approved_by.display_name} · ${formatDay(source.approved_at)}` : '—'}</dd></div>
          {source.citation && <div className="kb-meta-wide"><dt>Citation</dt><dd>{source.citation}</dd></div>}
        </dl>
      </section>

      <section className="card kb-card">
        <div className="card-heading"><div><h2>Full text</h2><p>The complete source as recorded in TRAFFIX</p></div></div>
        {source.content ? <div className="kb-fulltext">{source.content}</div> : <p className="kb-muted-pad">No text recorded for this source yet.</p>}
      </section>

      <section className="card kb-card">
        <div className="card-heading"><div><h2>What this source states</h2><p>Specific values TRAFFIX compares across sources to find disagreements</p></div></div>
        {provisions.length === 0 ? <p className="kb-muted-pad">No provisions recorded. Add the values this source sets so TRAFFIX can check them against other sources.</p> : (
          <div className="table-wrap">
            <table className="source-table">
              <thead><tr><th>TOPIC</th><th>VALUE</th><th>SECTION</th><th>STATEMENT</th>{canEdit && <th><span className="sr-only">Remove</span></th>}</tr></thead>
              <tbody>
                {provisions.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.topic_label}</strong></td>
                    <td className="kb-value">{p.value}</td>
                    <td>{p.section || '—'}</td>
                    <td className="kb-statement">{p.statement || '—'}</td>
                    {canEdit && <td><button type="button" className="icon-button" aria-label={`Remove ${p.topic_label}`} disabled={busy} onClick={() => void removeProvision(p.id)}><Icon name="close" size={15} /></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <form className="kb-inline-form" onSubmit={(event) => void addProvision(event)}>
            <label>Topic<input required minLength={3} value={draft.topic_label} placeholder="e.g. Minimum survey length per peak" onChange={(e) => setDraft({ ...draft, topic_label: e.target.value })} /></label>
            <label>Value<input required value={draft.value} placeholder="e.g. 2 hours" onChange={(e) => setDraft({ ...draft, value: e.target.value })} /></label>
            <label>Section<input value={draft.section} placeholder="e.g. 3.1" onChange={(e) => setDraft({ ...draft, section: e.target.value })} /></label>
            <label className="kb-wide">Statement<input value={draft.statement} placeholder="The wording in the source" onChange={(e) => setDraft({ ...draft, statement: e.target.value })} /></label>
            <button className="button button-secondary" disabled={busy}><Icon name="plus" size={14} /> Add provision</button>
          </form>
        )}
      </section>

      {conflicts.length > 0 && (
        <section className="card kb-card">
          <div className="card-heading"><div><h2>Disagreements involving this source</h2><p>How this source ranks against others on the same topic</p></div></div>
          <ul className="kb-conflict-list">
            {conflicts.map((conflict) => {
              const mine = conflict.positions.find((p) => p.source.id === source.id)
              return (
                <li key={conflict.topic}>
                  <button type="button" onClick={() => go(`conflict/${encodeURIComponent(conflict.topic)}`)}>
                    <span className="kb-conflict-main"><strong>{conflict.topic_label}</strong><small>This source: {mine?.value} · {mine?.rank ? `ranked #${mine.rank}` : 'not eligible until approved'}</small></span>
                    <StatePill state={conflict.state} />
                    <Icon name="chevron" size={16} />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </article>
  )
}

// ------------------------------------------------------------ new source

type ProvisionDraft = { topic_label: string; value: string; section: string; statement: string }
const EMPTY_PROVISION: ProvisionDraft = { topic_label: '', value: '', section: '', statement: '' }

function NewSourcePage({ go, onNotice }: { go: (path: string) => void; onNotice: Notice }) {
  const [form, setForm] = useState({
    title: '', authority: 'local_method' as Authority, category: '', jurisdiction: '', specificity: 'city' as Specificity,
    version: '', effective_date: '', review_due: '', summary: '', content: '', citation: '', status: 'in_review' as 'draft' | 'in_review',
  })
  const [provisions, setProvisions] = useState<ProvisionDraft[]>([{ ...EMPTY_PROVISION }])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((previous) => ({ ...previous, [key]: value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const body = {
        ...form,
        effective_date: form.effective_date || null,
        review_due: form.review_due || null,
        provisions: provisions.filter((p) => p.topic_label.trim() || p.value.trim()),
      }
      const result = await kbApi<{ source: Source; affected_conflicts: Conflict[] }>('/api/knowledge/sources', json('POST', body))
      const disagreements = result.affected_conflicts.length
      onNotice(disagreements
        ? `Source added. It disagrees with existing sources on ${disagreements} topic${disagreements === 1 ? '' : 's'}; review them before approving.`
        : 'Source added. A reviewer must approve it before TRAFFIX uses it.')
      go(`source/${result.source.id}`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add the source.')
    } finally {
      setBusy(false)
    }
  }

  const updateProvision = (index: number, key: keyof ProvisionDraft, value: string) =>
    setProvisions((items) => items.map((item, i) => (i === index ? { ...item, [key]: value } : item)))

  return (
    <div className="kb-page">
      <BackLink onClick={() => go('')}>Knowledge base</BackLink>
      <PageHeader eyebrow="GROUNDED RESPONSES" title="Add source" description="Record the document, its authority and the specific values it states. A reviewer approves it before TRAFFIX relies on it." />
      <form className="kb-form" onSubmit={(event) => void submit(event)}>
        {error && <ErrorNote message={error} />}
        <section className="card kb-form-section">
          <h2>About the source</h2>
          <label className="kb-wide">Title<input required minLength={3} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Harare intersection survey guide" /></label>
          <fieldset className="kb-wide kb-choice-grid">
            <legend>Authority <small>Decides precedence when sources disagree, highest first</small></legend>
            {AUTHORITIES.map((item, index) => (
              <label key={item.key} className={`kb-choice ${form.authority === item.key ? 'on' : ''}`}>
                <input type="radio" name="authority" value={item.key} checked={form.authority === item.key} onChange={() => set('authority', item.key)} />
                <span><b>{index + 1}. {item.label}</b><small>{item.hint}</small></span>
              </label>
            ))}
          </fieldset>
          <label>Jurisdiction<input value={form.jurisdiction} onChange={(e) => set('jurisdiction', e.target.value)} placeholder="e.g. Harare" /></label>
          <label>Applies to<select value={form.specificity} onChange={(e) => set('specificity', e.target.value as Specificity)}>{SPECIFICITY.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
          <label>Category<input value={form.category} onChange={(e) => set('category', e.target.value)} placeholder="e.g. Project methodology" /></label>
          <label>Version<input value={form.version} onChange={(e) => set('version', e.target.value)} placeholder="e.g. v1.3" /></label>
          <label>Effective date<input type="date" value={form.effective_date} onChange={(e) => set('effective_date', e.target.value)} /></label>
          <label>Review due<input type="date" value={form.review_due} onChange={(e) => set('review_due', e.target.value)} /></label>
          <label className="kb-wide">Citation or link<input value={form.citation} onChange={(e) => set('citation', e.target.value)} placeholder="Where the original can be found" /></label>
          <label className="kb-wide">Summary<textarea rows={2} value={form.summary} onChange={(e) => set('summary', e.target.value)} /></label>
          <label className="kb-wide">Full text<textarea rows={10} value={form.content} onChange={(e) => set('content', e.target.value)} placeholder="Paste the approved text of the source" /></label>
        </section>

        <section className="card kb-form-section">
          <h2>What it states <small>TRAFFIX compares these values with other sources on the same topic</small></h2>
          {provisions.map((provision, index) => (
            <div className="kb-provision-row kb-wide" key={index}>
              <label>Topic<input value={provision.topic_label} onChange={(e) => updateProvision(index, 'topic_label', e.target.value)} placeholder="e.g. Minimum survey length per peak" /></label>
              <label>Value<input value={provision.value} onChange={(e) => updateProvision(index, 'value', e.target.value)} placeholder="e.g. 2 hours" /></label>
              <label>Section<input value={provision.section} onChange={(e) => updateProvision(index, 'section', e.target.value)} placeholder="3.1" /></label>
              <label className="kb-statement-field">Statement<input value={provision.statement} onChange={(e) => updateProvision(index, 'statement', e.target.value)} placeholder="The wording in the source" /></label>
              <button type="button" className="icon-button" aria-label="Remove this provision" disabled={provisions.length === 1} onClick={() => setProvisions((items) => items.filter((_, i) => i !== index))}><Icon name="close" size={15} /></button>
            </div>
          ))}
          <button type="button" className="button button-secondary kb-add-row" onClick={() => setProvisions((items) => [...items, { ...EMPTY_PROVISION }])}><Icon name="plus" size={14} /> Add another</button>
        </section>

        <div className="kb-form-foot">
          <label className="kb-check"><input type="checkbox" checked={form.status === 'draft'} onChange={(e) => set('status', e.target.checked ? 'draft' : 'in_review')} /> Save as draft (not ready for review)</label>
          <div>
            <button type="button" className="button button-secondary" onClick={() => go('')}>Cancel</button>
            <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Add source'}</button>
          </div>
        </div>
      </form>
    </div>
  )
}

// ---------------------------------------------------------- conflict page

function ConflictPage({ topic, go, onNotice }: { topic: string; go: (path: string) => void; onNotice: Notice }) {
  const { user } = useAuth()
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const [error, setError] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [nextStep, setNextStep] = useState<NextStep>('apply')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const next = await kbApi<Conflict>(`/api/knowledge/conflicts/${encodeURIComponent(topic)}`)
      setConflict(next)
      setChosen(next.applied_provision_id ?? next.suggested_provision_id)
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load this disagreement.')
    }
  }, [topic])
  useEffect(() => { void load() }, [load])

  async function decide(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await kbApi<Conflict>(`/api/knowledge/conflicts/${encodeURIComponent(topic)}/decision`, json('POST', { next_step: nextStep, chosen_provision_id: chosen, reason }))
      onNotice(result.state === 'resolved' ? 'Decision recorded. TRAFFIX will apply the selected source on this topic.' : `Recorded: ${STATE_LABEL[result.state].toLowerCase()}.`)
      setReason('')
      await load()
    } catch (caught) {
      onNotice(caught instanceof Error ? caught.message : 'Could not record the decision.', 'error')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <><BackLink onClick={() => go('')}>Knowledge base</BackLink><ErrorNote message={error} /></>
  if (!conflict) return <Loading />
  const reviewer = REVIEW_ROLES.has(user.role)
  const eligible = conflict.positions.filter((p) => p.eligible)
  const nameOf = (id: string | null) => conflict.positions.find((p) => p.provision_id === id)
  const decidable = conflict.state !== 'watch'

  return (
    <div className="kb-page">
      <BackLink onClick={() => go('')}>Knowledge base</BackLink>
      <PageHeader eyebrow="SOURCES DISAGREE" title={conflict.topic_label} description={STATE_HELP[conflict.state]} actions={<StatePill state={conflict.state} />} />

      <div className={`kb-suggestion ${conflict.tie ? 'tie' : ''}`}>
        <Icon name={conflict.tie ? 'alert' : 'shield'} size={18} />
        <div>
          <strong>{conflict.tie ? 'The precedence rules cannot choose' : conflict.suggested_provision_id ? `Suggested: ${nameOf(conflict.suggested_provision_id)?.value} from ${nameOf(conflict.suggested_provision_id)?.source.title}` : 'No approved source to apply yet'}</strong>
          {conflict.suggestion_reason && <p>{conflict.suggestion_reason}</p>}
          {conflict.applied_provision_id && <p className="kb-applied"><Icon name="check" size={13} /> Currently applied: <b>{nameOf(conflict.applied_provision_id)?.value}</b> ({nameOf(conflict.applied_provision_id)?.source.title})</p>}
        </div>
      </div>

      <section className="kb-positions" aria-label="Positions, highest precedence first">
        {conflict.positions.map((position) => {
          const isSuggested = position.provision_id === conflict.suggested_provision_id
          return (
            <article key={position.provision_id} className={`card kb-position ${position.eligible ? '' : 'ineligible'} ${isSuggested ? 'suggested' : ''}`}>
              <header>
                <span className="kb-rank">{position.rank ? `#${position.rank}` : '—'}</span>
                <div>
                  <a href={`#knowledge/source/${position.source.id}`} onClick={(event) => { event.preventDefault(); go(`source/${position.source.id}`) }}>{position.source.title}</a>
                  <small>{position.source.authority_label} · {position.source.jurisdiction || position.source.specificity} ({position.source.specificity}) · {position.source.version || 'no version'} · effective {formatDay(position.source.effective_date)}</small>
                </div>
                {isSuggested && <span className="kb-pill kb-state-resolved"><i />Suggested</span>}
                {!position.eligible && <span className={`kb-pill kb-status-${position.source.status}`}><i />{STATUS_LABEL[position.source.status]}: cannot decide</span>}
              </header>
              <div className="kb-position-value">{position.value}</div>
              {position.statement && <blockquote>{position.statement}{position.section && <cite>Section {position.section}</cite>}</blockquote>}
            </article>
          )
        })}
      </section>

      {decidable && (reviewer ? (
        <form className="card kb-decision" onSubmit={(event) => void decide(event)}>
          <h2>What should happen next?</h2>
          <fieldset>
            <legend>Which source takes precedence?</legend>
            {eligible.map((position) => (
              <label key={position.provision_id} className={`kb-choice ${chosen === position.provision_id ? 'on' : ''}`}>
                <input type="radio" name="chosen" checked={chosen === position.provision_id} onChange={() => setChosen(position.provision_id)} />
                <span><b>{position.value}</b> — {position.source.title}{position.provision_id === conflict.suggested_provision_id && <em> (suggested)</em>}</span>
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Next step</legend>
            {NEXT_STEPS.map((step) => (
              <label key={step.key} className={`kb-choice ${nextStep === step.key ? 'on' : ''}`}>
                <input type="radio" name="next" checked={nextStep === step.key} onChange={() => setNextStep(step.key)} />
                <span><b>{step.label}</b><small>{step.detail}</small></span>
              </label>
            ))}
          </fieldset>
          <label className="kb-reason">Reason <small>Recorded with your name so others can follow the decision</small>
            <textarea required minLength={5} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={nextStep === 'apply' ? 'e.g. The city guide governs all Harare surveys.' : 'e.g. Waiting for the city engineer to confirm.'} />
          </label>
          {nextStep === 'apply' && chosen && chosen !== conflict.suggested_provision_id && conflict.suggested_provision_id && (
            <p className="kb-override"><Icon name="alert" size={14} /> You are choosing a lower-ranked source than the rules suggest. Explain why in the reason.</p>
          )}
          <div className="kb-form-foot"><span /><button className="button button-primary" disabled={busy || (nextStep === 'apply' && !chosen)}>Record decision</button></div>
        </form>
      ) : (
        <div className="kb-banner"><Icon name="info" size={16} /><span>A reviewer, engineer or administrator records what takes precedence here.</span></div>
      ))}

      {(conflict.history?.length ?? 0) > 0 && (
        <section className="card kb-card">
          <div className="card-heading"><div><h2>Decision history</h2><p>Every decision is kept, newest first</p></div></div>
          <ol className="kb-history">
            {conflict.history?.map((decision) => (
              <li key={decision.id}>
                <strong>{NEXT_STEPS.find((s) => s.key === decision.next_step)?.label}{decision.chosen_provision_id && nameOf(decision.chosen_provision_id) ? `: ${nameOf(decision.chosen_provision_id)?.value}` : ''}</strong>
                <span>{decision.reason}</span>
                <small>{decision.decided_by?.display_name ?? 'Unknown'} · {formatDay(decision.decided_at)}</small>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
