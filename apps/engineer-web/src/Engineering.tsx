import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { notifyUnauthorized } from '../../../shared/auth'
import './Engineering.css'

type Project = {
  id: string
  name: string
  description: string
  client: string
  location: { city: string; province: string; country: string }
  status: string
  created_at: string
}

type Intersection = {
  id: string
  project_id: string
  name: string
  intersection_type: string
  latitude: number | null
  longitude: number | null
  approach_count: number
  status: string
}

type Approach = {
  id: string
  name: string
  lane_count: number
  width: number
  allowed_movements: string[]
}

type Geometry = {
  id: string
  intersection_id: string
  version: number
  source: string
  units: string
  geometry: {
    approaches: Approach[]
    pedestrian_crossings: { id: string }[]
    signalised: boolean
    available_width: number | null
  }
}

type Dataset = {
  id: string
  intersection_id: string
  source_video_id: string
  observations: {
    counts: { approach: string; vehicle_class: string; count: number; classification: string }[]
    movement_note: string
  }
}

type Alternative = {
  id: string
  name: string
  strategy: string
  validation_status: string
  changes: Record<string, unknown>
  assumptions: Record<string, unknown>
  validation: { valid: boolean; errors: string[]; warnings: string[] }
}

type Simulation = {
  id: string
  scenario: string
  engine: string
  status: string
  metrics: {
    average_travel_time_seconds: number
    average_waiting_time_seconds: number
    average_speed_mps: number
    maximum_queue_vehicles: number
    completed_trips: number
    teleports: number
    volume_input: number
    limitations: string[]
  }
}

type Comparison = {
  baseline: Simulation | null
  alternatives: { alternative: Alternative; simulation: Simulation | null }[]
}

type Props = {
  onNotice: (message: string, tone?: 'success' | 'error') => void
}

const DEFAULT_APPROACHES: Approach[] = [
  { id: 'N', name: 'North', lane_count: 2, width: 7, allowed_movements: ['left', 'straight', 'right'] },
  { id: 'S', name: 'South', lane_count: 2, width: 7, allowed_movements: ['left', 'straight', 'right'] },
  { id: 'E', name: 'East', lane_count: 1, width: 3.5, allowed_movements: ['left', 'straight', 'right'] },
  { id: 'W', name: 'West', lane_count: 1, width: 3.5, allowed_movements: ['left', 'straight', 'right'] },
]

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new Error('Cannot reach the TRAFFIX API. Check that the backend is running.')
  }
  if (response.status === 401) notifyUnauthorized()
  const payload = await response.json().catch(() => null) as { detail?: unknown } | null
  if (!response.ok) {
    const detail = payload?.detail
    if (Array.isArray(detail)) throw new Error((detail[0] as { msg?: string })?.msg ?? 'Check the form.')
    throw new Error(typeof detail === 'string' ? detail : `Request failed (${response.status})`)
  }
  return payload as T
}

async function optionalApi<T>(url: string): Promise<T | null> {
  const response = await fetch(url)
  if (response.status === 404) return null
  if (response.status === 401) notifyUnauthorized()
  const payload = await response.json().catch(() => null) as { detail?: unknown } | null
  if (!response.ok) {
    throw new Error(typeof payload?.detail === 'string' ? payload.detail : `Request failed (${response.status})`)
  }
  return payload as T
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds))
}

type StepState = 'complete' | 'active' | 'ready' | 'blocked'
type StepInfo = { number: number; id: string; title: string; state: StepState; waitingOn?: number; hint: string }

const STEP_LABEL: Record<StepState, string> = { complete: 'Complete', active: 'In progress', ready: 'Ready', blocked: 'Not started' }

function StepStatus({ step }: { step: StepInfo }) {
  return (
    <span className={`step-status ${step.state}`}>
      <i aria-hidden="true" />
      {step.state === 'blocked' && step.waitingOn ? `Needs step ${step.waitingOn}` : STEP_LABEL[step.state]}
    </span>
  )
}

function goToStep(id: string) {
  const card = document.getElementById(id)
  if (!card) return
  card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  const target = card.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), button:not([disabled])')
  window.setTimeout(() => (target ?? card).focus({ preventScroll: true }), 350)
}

function WorkflowProgress({ steps }: { steps: StepInfo[] }) {
  const done = steps.filter((step) => step.state === 'complete').length
  const next = steps.find((step) => step.state === 'active' || step.state === 'ready')
  return (
    <nav className="workflow-progress" aria-label="Workflow progress">
      <div className="workflow-progress-head">
        <span><b>{done} of {steps.length}</b> steps complete</span>
        <span className="progress-track" aria-hidden="true"><i style={{ width: `${(done / steps.length) * 100}%` }} /></span>
      </div>
      <ol>
        {steps.map((step) => (
          <li key={step.id} className={step.state}>
            <button type="button" onClick={() => goToStep(step.id)} aria-current={next?.id === step.id ? 'step' : undefined}>
              <span className="step-number" aria-hidden="true">{step.state === 'complete' ? '✓' : step.number}</span>
              <span className="step-copy"><b>{step.title}</b><StepStatus step={step} /></span>
            </button>
          </li>
        ))}
      </ol>
      {next ? (
        <div className="next-step" role="status">
          <span><small>Next step</small><b>{next.number}. {next.title}</b><span>{next.hint}</span></span>
          <button type="button" className="engineering-button primary" onClick={() => goToStep(next.id)}>Go to step {next.number}</button>
        </div>
      ) : (
        <div className="next-step done" role="status"><span><small>All steps complete</small><b>Your report is ready to download.</b><span>Change any step to produce a new version.</span></span></div>
      )}
    </nav>
  )
}

export function EngineeringWorkflow({ onNotice }: Props) {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState('')
  const [intersections, setIntersections] = useState<Intersection[]>([])
  const [intersectionId, setIntersectionId] = useState('')
  const [geometry, setGeometry] = useState<Geometry | null>(null)
  const [dataset, setDataset] = useState<Dataset | null>(null)
  const [alternatives, setAlternatives] = useState<Alternative[]>([])
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [videoId, setVideoId] = useState('')
  const [jobStatus, setJobStatus] = useState('')
  const [reportId, setReportId] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [projectForm, setProjectForm] = useState({ name: '', description: '', client: '', city: 'Harare', province: 'Harare' })
  const [intersectionForm, setIntersectionForm] = useState({ name: '', intersection_type: 'signalised_four_leg', approach_count: 4 })
  const [approaches, setApproaches] = useState<Approach[]>(DEFAULT_APPROACHES)
  const [pedestrianAccess, setPedestrianAccess] = useState(true)
  const [signalised, setSignalised] = useState(true)
  const [availableWidth, setAvailableWidth] = useState(30)

  const selectedProject = projects.find((project) => project.id === projectId) ?? null
  const selectedIntersection = intersections.find((item) => item.id === intersectionId) ?? null
  const observedTotal = useMemo(
    () => dataset?.observations.counts.reduce((sum, item) => sum + item.count, 0) ?? 0,
    [dataset],
  )

  const simulatedAlternatives = comparison?.alternatives.filter((item) => item.simulation).length ?? 0
  const steps: StepInfo[] = [
    {
      number: 1, id: 'step-setup', title: 'Project & intersection',
      state: intersectionId ? 'complete' : projects.length ? 'active' : 'ready',
      hint: projects.length ? 'Add or choose the intersection you are assessing.' : 'Create a project, then add the intersection you are assessing.',
    },
    {
      number: 2, id: 'step-footage', title: 'Footage & observations',
      state: !intersectionId ? 'blocked' : dataset ? 'complete' : videoId || jobStatus ? 'active' : 'ready', waitingOn: 1,
      hint: !videoId ? 'Upload a recording of this intersection.' : jobStatus === 'completed' ? 'Analysis finished. Create the traffic dataset.' : jobStatus ? 'Analysis is running. Wait for it to finish.' : 'Start analysis on the uploaded recording.',
    },
    {
      number: 3, id: 'step-geometry', title: 'Geometry review',
      state: !intersectionId ? 'blocked' : geometry ? 'complete' : 'ready', waitingOn: 1,
      hint: 'Check each approach and its lanes, then save the geometry.',
    },
    {
      number: 4, id: 'step-alternatives', title: 'Alternatives & simulation',
      state: !geometry || !dataset ? 'blocked' : comparison?.baseline && simulatedAlternatives > 0 ? 'complete' : alternatives.length || comparison?.baseline ? 'active' : 'ready',
      waitingOn: !dataset ? 2 : 3,
      hint: !comparison?.baseline ? 'Run the baseline, then generate and simulate alternatives.' : alternatives.length ? 'Simulate at least one alternative to compare with the baseline.' : 'Generate alternatives to compare with the baseline.',
    },
    {
      number: 5, id: 'step-report', title: 'Engineering report',
      state: reportId ? 'complete' : !comparison?.baseline || simulatedAlternatives === 0 ? 'blocked' : 'ready', waitingOn: 4,
      hint: 'Generate the comparative PDF for review.',
    },
  ]
  const stepById = (id: string) => steps.find((step) => step.id === id)!

  const loadProjects = useCallback(async () => {
    try {
      const current = await api<Project[]>('/api/v1/projects')
      setProjects(current)
      if (!projectId && current[0]) setProjectId(current[0].id)
      setError('')
    } catch (caught) {
      setError(errorText(caught, 'Could not load projects.'))
    }
  }, [projectId])

  const loadIntersections = useCallback(async (id: string) => {
    if (!id) {
      setIntersections([])
      setIntersectionId('')
      return
    }
    try {
      const project = await api<Project & { intersections: Intersection[] }>(`/api/v1/projects/${id}`)
      setIntersections(project.intersections)
      setIntersectionId((current) => project.intersections.some((item) => item.id === current) ? current : project.intersections[0]?.id ?? '')
    } catch (caught) {
      setError(errorText(caught, 'Could not load intersections.'))
    }
  }, [])

  const loadIntersectionState = useCallback(async (id: string) => {
    if (!id) {
      setGeometry(null)
      setDataset(null)
      setAlternatives([])
      setComparison(null)
      return
    }
    try {
      const [currentGeometry, observation, currentComparison] = await Promise.all([
        optionalApi<Geometry>(`/api/v1/intersections/${id}/geometry`),
        optionalApi<{ dataset: Dataset; counts: unknown[]; movements: unknown[] }>(`/api/v1/intersections/${id}/observations`),
        optionalApi<Comparison>(`/api/v1/intersections/${id}/comparison`),
      ])
      setGeometry(currentGeometry)
      setDataset(observation?.dataset ?? null)
      setComparison(currentComparison)
      setAlternatives(currentComparison?.alternatives.map((item) => item.alternative) ?? [])
      if (currentGeometry) {
        setApproaches(currentGeometry.geometry.approaches)
        setPedestrianAccess(currentGeometry.geometry.pedestrian_crossings.length > 0)
        setSignalised(currentGeometry.geometry.signalised)
        setAvailableWidth(currentGeometry.geometry.available_width ?? 30)
      }
      setError('')
    } catch (caught) {
      setError(errorText(caught, 'Could not load the intersection workflow.'))
    }
  }, [])

  useEffect(() => { void loadProjects() }, [loadProjects])
  useEffect(() => { void loadIntersections(projectId) }, [projectId, loadIntersections])
  useEffect(() => { void loadIntersectionState(intersectionId) }, [intersectionId, loadIntersectionState])

  const createProject = async (event: FormEvent) => {
    event.preventDefault()
    setBusy('project')
    try {
      const created = await api<Project>('/api/v1/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectForm.name,
          description: projectForm.description,
          client: projectForm.client,
          location: {
            city: projectForm.city,
            province: projectForm.province,
            country: 'Zimbabwe',
          },
        }),
      })
      setProjects((items) => [created, ...items])
      setProjectId(created.id)
      setProjectForm({ name: '', description: '', client: '', city: 'Harare', province: 'Harare' })
      onNotice(`Project “${created.name}” created.`)
    } catch (caught) {
      setError(errorText(caught, 'Could not create the project.'))
    } finally {
      setBusy('')
    }
  }

  const createIntersection = async (event: FormEvent) => {
    event.preventDefault()
    if (!projectId) return
    setBusy('intersection')
    try {
      const created = await api<Intersection>('/api/v1/intersections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project_id: projectId, ...intersectionForm }),
      })
      setIntersections((items) => [created, ...items])
      setIntersectionId(created.id)
      setIntersectionForm({ name: '', intersection_type: 'signalised_four_leg', approach_count: 4 })
      onNotice(`Intersection “${created.name}” created.`)
    } catch (caught) {
      setError(errorText(caught, 'Could not create the intersection.'))
    } finally {
      setBusy('')
    }
  }

  const saveGeometry = async () => {
    if (!intersectionId) return
    setBusy('geometry')
    try {
      const version = (geometry?.version ?? 0) + 1
      await api(`/api/v1/intersections/${intersectionId}/geometry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          version,
          source: 'engineer_verified',
          units: 'metres',
          approaches,
          pedestrian_crossings: pedestrianAccess ? [{ id: 'north' }] : [],
          signalised,
          available_width: availableWidth,
        }),
      })
      await loadIntersectionState(intersectionId)
      onNotice(`Geometry version ${version} saved.`)
    } catch (caught) {
      setError(errorText(caught, 'Could not save geometry.'))
    } finally {
      setBusy('')
    }
  }

  const uploadVideo = async (file: File) => {
    if (!intersectionId) return
    setBusy('upload')
    setJobStatus('uploading')
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('source', 'smartphone')
      form.append('camera_direction', 'north')
      form.append('description', 'Engineering workflow recording')
      const uploaded = await api<{ video_id: string }>(`/api/v1/intersections/${intersectionId}/videos`, {
        method: 'POST',
        body: form,
      })
      setVideoId(uploaded.video_id)
      setJobStatus('uploaded')
      onNotice('Recording uploaded. Start analysis when ready.')
    } catch (caught) {
      setError(errorText(caught, 'Could not upload the recording.'))
      setJobStatus('failed')
    } finally {
      setBusy('')
    }
  }

  const startAnalysis = async () => {
    if (!videoId) return
    setBusy('analysis')
    setJobStatus('queued')
    try {
      const started = await api<{ job_id: string }>(`/api/v1/videos/${videoId}/analyse`, { method: 'POST' })
      for (let attempt = 0; attempt < 120; attempt += 1) {
        await wait(1000)
        const job = await api<{ status: string; error: string | null }>(`/api/v1/jobs/${started.job_id}`)
        setJobStatus(job.status)
        if (job.status === 'completed') {
          onNotice('Traffic analysis completed.')
          break
        }
        if (job.status === 'failed') throw new Error(job.error ?? 'Traffic analysis failed.')
      }
    } catch (caught) {
      setError(errorText(caught, 'Could not run traffic analysis.'))
      setJobStatus('failed')
    } finally {
      setBusy('')
    }
  }

  const createObservations = async () => {
    if (!intersectionId || !videoId) return
    setBusy('observations')
    try {
      const created = await api<{ dataset_id: string }>(`/api/v1/intersections/${intersectionId}/observations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: videoId, interval_minutes: 15 }),
      })
      await loadIntersectionState(intersectionId)
      onNotice(`Traffic dataset ${created.dataset_id} created.`)
    } catch (caught) {
      setError(errorText(caught, 'Could not create traffic observations.'))
    } finally {
      setBusy('')
    }
  }

  const generateAlternatives = async () => {
    if (!intersectionId || !geometry || !dataset) return
    setBusy('alternatives')
    try {
      const created = await api<{ alternatives: Alternative[] }>(`/api/v1/intersections/${intersectionId}/alternatives`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseline_geometry_id: geometry.id,
          traffic_dataset_id: dataset.id,
          strategies: ['signal_optimisation', 'lane_reconfiguration', 'geometric_improvement'],
          count: 3,
        }),
      })
      setAlternatives(created.alternatives)
      onNotice('Three candidate alternatives generated.')
    } catch (caught) {
      setError(errorText(caught, 'Could not generate alternatives.'))
    } finally {
      setBusy('')
    }
  }

  const simulateBaseline = async () => {
    if (!intersectionId || !geometry || !dataset) return
    setBusy('baseline')
    try {
      await api(`/api/v1/intersections/${intersectionId}/baseline-simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geometry_id: geometry.id,
          traffic_dataset_id: dataset.id,
          simulation_duration_seconds: 3600,
          warmup_seconds: 300,
          random_seed: 42,
          simulation_engine: 'sumo',
        }),
      })
      await loadIntersectionState(intersectionId)
      onNotice('Baseline simulation completed.')
    } catch (caught) {
      setError(errorText(caught, 'Could not run the baseline simulation.'))
    } finally {
      setBusy('')
    }
  }

  const simulateAlternative = async (alternativeId: string) => {
    if (!dataset) return
    setBusy(alternativeId)
    try {
      await api(`/api/v1/alternatives/${alternativeId}/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          traffic_dataset_id: dataset.id,
          simulation_duration_seconds: 3600,
          warmup_seconds: 300,
          random_seed: 42,
          simulation_engine: 'sumo',
        }),
      })
      await loadIntersectionState(intersectionId)
      onNotice('Alternative simulation completed.')
    } catch (caught) {
      setError(errorText(caught, 'Could not simulate the alternative.'))
    } finally {
      setBusy('')
    }
  }

  const createReport = async () => {
    if (!intersectionId) return
    setBusy('report')
    try {
      const created = await api<{ id: string }>('/api/v1/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intersection_id: intersectionId,
          report_type: 'comparative_engineering',
          include: { geometry: true, traffic_counts: true, alternatives: true, limitations: true },
          format: 'pdf',
        }),
      })
      setReportId(created.id)
      onNotice('Comparative PDF report generated.')
    } catch (caught) {
      setError(errorText(caught, 'Could not generate the report.'))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="engineering-workflow">
      <header className="engineering-header">
        <div>
          <span className="engineering-eyebrow">TRAFFIX MVP</span>
          <h1>Engineering workflow</h1>
          <p>From footage to a defensible, comparable intersection assessment.</p>
        </div>
        <span className="local-pill"><i /> Local engineering workspace</span>
      </header>

      {error && <div className="engineering-error" role="alert">{error}</div>}

      <WorkflowProgress steps={steps} />

      <div className="workflow-grid">
        <section className={`engineering-card setup-card ${stepById('step-setup').state}`} id="step-setup" tabIndex={-1} aria-labelledby="step-setup-title">
          <div className="engineering-card-head"><span>01</span><div><h2 id="step-setup-title">Project & intersection</h2><p>Create the assessment context.</p></div><StepStatus step={stepById('step-setup')} /></div>
          <form onSubmit={(event) => void createProject(event)} className="compact-form">
            <label>Project name<input value={projectForm.name} onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })} required minLength={2} /></label>
            <div className="two-fields">
              <label>City<input value={projectForm.city} onChange={(event) => setProjectForm({ ...projectForm, city: event.target.value })} /></label>
              <label>Province<input value={projectForm.province} onChange={(event) => setProjectForm({ ...projectForm, province: event.target.value })} /></label>
            </div>
            <button className="engineering-button primary" disabled={busy === 'project'}>{busy === 'project' ? 'Creating…' : 'Create project'}</button>
          </form>
          {projects.length > 0 && (
            <label className="select-label">Selected project<select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          )}
          {selectedProject && (
            <form onSubmit={(event) => void createIntersection(event)} className="compact-form intersection-form">
              <label>Intersection name<input value={intersectionForm.name} onChange={(event) => setIntersectionForm({ ...intersectionForm, name: event.target.value })} required minLength={2} /></label>
              <label>Type<select value={intersectionForm.intersection_type} onChange={(event) => setIntersectionForm({ ...intersectionForm, intersection_type: event.target.value })}><option value="signalised_four_leg">Signalised four-leg</option><option value="unsignalised_four_leg">Unsignalised four-leg</option><option value="three_leg">Three-leg</option></select></label>
              <button className="engineering-button secondary" disabled={busy === 'intersection'}>{busy === 'intersection' ? 'Creating…' : 'Add intersection'}</button>
            </form>
          )}
          {intersections.length > 0 && <label className="select-label">Active intersection<select value={intersectionId} onChange={(event) => setIntersectionId(event.target.value)}>{intersections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        </section>

        <section className={`engineering-card footage-card ${stepById('step-footage').state}`} id="step-footage" tabIndex={-1} aria-labelledby="step-footage-title">
          <div className="engineering-card-head"><span>02</span><div><h2 id="step-footage-title">Footage & observations</h2><p>Upload, analyse and preserve the source dataset.</p></div><StepStatus step={stepById('step-footage')} /></div>
          {stepById('step-footage').state === 'blocked' && <p className="step-blocked">Finish step 1 first: create or choose an intersection.</p>}
          <label className="file-drop">
            <input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadVideo(file) }} disabled={!intersectionId || busy === 'upload'} />
            <strong>{busy === 'upload' ? 'Uploading…' : 'Choose an MP4 or WebM recording'}</strong>
            <small>Maximum 500 MB · original file preserved</small>
          </label>
          <div className="workflow-actions">
            <button className="engineering-button secondary" disabled={!videoId || busy === 'analysis'} onClick={() => void startAnalysis()}>{busy === 'analysis' ? 'Analysing…' : 'Start analysis'}</button>
            <button className="engineering-button primary" disabled={!videoId || jobStatus !== 'completed' || busy === 'observations'} onClick={() => void createObservations()}>{busy === 'observations' ? 'Creating…' : 'Create traffic dataset'}</button>
          </div>
          <div className="status-line"><span className={`status-dot ${jobStatus === 'completed' ? 'complete' : ''}`} /><strong>{jobStatus || 'Waiting for footage'}</strong></div>
          {dataset && <div className="dataset-summary"><span><b>{observedTotal}</b> observed road users</span><span><b>{dataset.observations.counts.length}</b> vehicle classes</span><small>{dataset.observations.movement_note}</small></div>}
        </section>

        <section className={`engineering-card geometry-card ${stepById('step-geometry').state}`} id="step-geometry" tabIndex={-1} aria-labelledby="step-geometry-title">
          <div className="engineering-card-head"><span>03</span><div><h2 id="step-geometry-title">Geometry review</h2><p>Correct the proposed intersection before assessment.</p></div><StepStatus step={stepById('step-geometry')} /></div>
          {stepById('step-geometry').state === 'blocked' && <p className="step-blocked">Finish step 1 first: create or choose an intersection.</p>}
          <GeometryEditor approaches={approaches} onChange={setApproaches} />
          <div className="geometry-controls">
            <label>Available road reserve (m)<input type="number" min="0" step="0.5" value={availableWidth} onChange={(event) => setAvailableWidth(Number(event.target.value))} /></label>
            <label className="toggle-label"><input type="checkbox" checked={pedestrianAccess} onChange={(event) => setPedestrianAccess(event.target.checked)} /> Pedestrian crossing configured</label>
            <label className="toggle-label"><input type="checkbox" checked={signalised} onChange={(event) => setSignalised(event.target.checked)} /> Signalised intersection</label>
          </div>
          <button className="engineering-button primary wide" disabled={!intersectionId || busy === 'geometry'} onClick={() => void saveGeometry()}>{busy === 'geometry' ? 'Saving…' : `Save geometry ${geometry ? `v${geometry.version + 1}` : 'v1'}`}</button>
        </section>

        <section className={`engineering-card alternatives-card ${stepById('step-alternatives').state}`} id="step-alternatives" tabIndex={-1} aria-labelledby="step-alternatives-title">
          <div className="engineering-card-head"><span>04</span><div><h2 id="step-alternatives-title">Alternatives & simulation</h2><p>Generate controlled candidates and compare them under the same demand.</p></div><StepStatus step={stepById('step-alternatives')} /></div>
          {stepById('step-alternatives').state === 'blocked' && <p className="step-blocked">Needs {[!dataset && 'a traffic dataset (step 2)', !geometry && 'saved geometry (step 3)'].filter(Boolean).join(' and ')}.</p>}
          <div className="workflow-actions">
            <button className="engineering-button secondary" disabled={!geometry || !dataset || busy === 'alternatives'} onClick={() => void generateAlternatives()}>{busy === 'alternatives' ? 'Generating…' : 'Generate three alternatives'}</button>
            <button className="engineering-button primary" disabled={!geometry || !dataset || busy === 'baseline'} onClick={() => void simulateBaseline()}>{busy === 'baseline' ? 'Simulating…' : 'Run baseline'}</button>
          </div>
          <div className="alternative-list">
            {alternatives.map((alternative) => (
              <article key={alternative.id} className="alternative-row">
                <span className="alternative-name"><b>{alternative.name}</b><small>{alternative.strategy.replaceAll('_', ' ')}</small></span>
                <span className={`validation ${alternative.validation_status}`}>{alternative.validation_status}</span>
                <button className="engineering-button quiet" disabled={busy === alternative.id || !dataset} onClick={() => void simulateAlternative(alternative.id)}>{busy === alternative.id ? 'Running…' : 'Simulate'}</button>
              </article>
            ))}
          </div>
          {comparison?.baseline && <SimulationSummary baseline={comparison.baseline} alternatives={comparison.alternatives} />}
        </section>

        <section className={`engineering-card report-card ${stepById('step-report').state}`} id="step-report" tabIndex={-1} aria-labelledby="step-report-title">
          <div className="engineering-card-head"><span>05</span><div><h2 id="step-report-title">Engineering report</h2><p>Export evidence, limitations and scenario comparison.</p></div><StepStatus step={stepById('step-report')} /></div>
          {stepById('step-report').state === 'blocked' && <p className="step-blocked">Best after step 4: run the baseline and simulate at least one alternative.</p>}
          <p className="report-copy">The report separates observed counts, engineer-verified geometry and comparative simulation outputs. It does not claim guaranteed real-world performance.</p>
          <button className="engineering-button primary wide" disabled={!intersectionId || busy === 'report'} onClick={() => void createReport()}>{busy === 'report' ? 'Generating…' : 'Generate comparative PDF'}</button>
          {reportId && <a className="report-link" href={`/api/v1/reports/${reportId}/download`} download>Download generated report</a>}
        </section>
      </div>

      <footer className="engineering-footer">
        <span>{selectedProject ? `Project: ${selectedProject.name}` : 'No project selected'}</span>
        <span>{selectedIntersection ? `Intersection: ${selectedIntersection.name}` : 'No intersection selected'}</span>
        <span>AI outputs require engineering review</span>
      </footer>
    </div>
  )
}

function GeometryEditor({ approaches, onChange }: { approaches: Approach[]; onChange: (approaches: Approach[]) => void }) {
  const update = (id: string, patch: Partial<Approach>) => {
    onChange(approaches.map((approach) => approach.id === id ? { ...approach, ...patch } : approach))
  }
  const remove = (id: string) => {
    if (approaches.length > 1) onChange(approaches.filter((approach) => approach.id !== id))
  }
  const add = () => {
    const id = `A${approaches.length + 1}`
    onChange([...approaches, { id, name: `Approach ${id}`, lane_count: 1, width: 3.5, allowed_movements: ['straight'] }])
  }
  return (
    <div className="geometry-editor">
      <svg className="intersection-preview" viewBox="0 0 400 220" role="img" aria-label="Editable intersection preview">
        <rect x="0" y="70" width="400" height="80" rx="4" fill="#26313b" />
        <rect x="160" y="0" width="80" height="220" rx="4" fill="#26313b" />
        <rect x="160" y="70" width="80" height="80" fill="#3d4a55" />
        <path d="M0 110H400M200 0V220" stroke="#87939e" strokeWidth="1" strokeDasharray="8 8" />
        {approaches.map((approach) => {
          const positions: Record<string, [number, number]> = { N: [200, 26], S: [200, 194], E: [365, 110], W: [35, 110] }
          const [x, y] = positions[approach.id] ?? [200, 110]
          return <g key={approach.id}><circle cx={x} cy={y} r="17" fill="#20a594" /><text x={x} y={y + 5} textAnchor="middle" fill="#fff" fontSize="13" fontWeight="700">{approach.id}</text></g>
        })}
      </svg>
      <div className="approach-list">
        {approaches.map((approach) => (
          <div className="approach-row" key={approach.id}>
            <span className="approach-badge">{approach.id}</span>
            <label>Lanes<input type="number" min="1" max="6" value={approach.lane_count} onChange={(event) => update(approach.id, { lane_count: Number(event.target.value) })} /></label>
            <label>Width (m)<input type="number" min="0.5" step="0.5" value={approach.width} onChange={(event) => update(approach.id, { width: Number(event.target.value) })} /></label>
            <button type="button" aria-label={`Remove ${approach.id}`} onClick={() => remove(approach.id)}>×</button>
          </div>
        ))}
        <button type="button" className="add-approach" onClick={add}>+ Add approach</button>
      </div>
    </div>
  )
}

/** Plain-language name for how a scenario was simulated; engine names stay in the docs. */
function methodLabel(engine: string | undefined): string {
  if (!engine) return '—'
  return engine === 'sumo' ? 'Full simulation' : 'Quick estimate'
}

function SimulationSummary({ baseline, alternatives }: { baseline: Simulation; alternatives: { alternative: Alternative; simulation: Simulation | null }[] }) {
  return (
    <div className="simulation-summary">
      <div className="simulation-row baseline-row"><span><b>Existing</b><small>Baseline</small></span><span><b>{baseline.metrics.average_waiting_time_seconds}s</b><small>average wait</small></span><span><b>{baseline.metrics.completed_trips}</b><small>completed trips</small></span><span><b>{methodLabel(baseline.engine)}</b><small>method</small></span></div>
      {alternatives.filter((item) => item.simulation).map(({ alternative, simulation }) => (
        <div className="simulation-row" key={alternative.id}>
          <span><b>{alternative.name}</b><small>{alternative.strategy.replaceAll('_', ' ')}</small></span>
          <span><b>{simulation?.metrics.average_waiting_time_seconds}s</b><small>average wait</small></span>
          <span><b>{simulation?.metrics.completed_trips}</b><small>completed trips</small></span>
          <span><b>{methodLabel(simulation?.engine)}</b><small>method</small></span>
        </div>
      ))}
      <small className="simulation-note">{baseline.engine === 'sumo' ? 'Simulated on a simplified network of this intersection.' : 'Quick estimate from the observed counts. Not a calibrated real-world forecast.'}</small>
    </div>
  )
}
