import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, OfflineError, uploadVideoFile, type Survey, type SurveyForm, type VisionStatus } from './api'
import { classColor, formatBytes, formatDate, formatDuration, formatRelative } from './format'
import { Icon, type IconName } from './Icon'
import { VideoCard } from './VideoCard'
import { BrandMark, ProfileMenu, siteHref, storageNotice, type Account, useAuth } from '../../../shared/auth'
import './App.css'

type Section = 'Overview' | 'Surveys' | 'Capture'
type Toast = { message: string; tone: 'success' | 'error' }
type Confirm = { title: string; body: string; action: string; run: () => Promise<void> }
type ZoomRange = { min: number; max: number; step: number }
type ZoomTrackCapabilities = MediaTrackCapabilities & { zoom?: ZoomRange }
type ZoomTrackSettings = MediaTrackSettings & { zoom?: number }

const DEFAULT_SURVEY_LOCATION = 'Harare, Zimbabwe'
const EMPTY_FORM: SurveyForm = { name: '', intersection: '', location: DEFAULT_SURVEY_LOCATION, camera_position: '' }
const SECTIONS: { name: Section; icon: IconName }[] = [
  { name: 'Overview', icon: 'overview' },
  { name: 'Surveys', icon: 'surveys' },
  { name: 'Capture', icon: 'capture' },
]
const SURVEY_PAGE_SIZE = 8

function sectionFromHash(): Section {
  const hash = window.location.hash.replace('#', '').toLowerCase()
  return SECTIONS.find((section) => section.name.toLowerCase() === hash)?.name ?? 'Overview'
}

/** Owners and administrators may delete; others never see a button that would be refused. */
function canDelete(user: Account, ownerId: string | undefined): boolean {
  return user.role === 'admin' || ownerId === user.id
}

function errorText(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback
}

function App() {
  const { user } = useAuth()
  const [section, setSection] = useState<Section>(sectionFromHash)
  const [surveys, setSurveys] = useState<Survey[]>([])
  const [loaded, setLoaded] = useState(false)
  const [offline, setOffline] = useState(false)
  const [offlineMessage, setOfflineMessage] = useState('')
  const [vision, setVision] = useState<VisionStatus | null>(null)
  const [activeSurveyId, setActiveSurveyId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [upload, setUpload] = useState<{ name: string; progress: number } | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [recording, setRecording] = useState(false)
  const [canRecord, setCanRecord] = useState(false)
  const [zoomRange, setZoomRange] = useState<ZoomRange | null>(null)
  const [cameraZoom, setCameraZoom] = useState(1)
  const [elapsed, setElapsed] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  const notify = useCallback((message: string, tone: Toast['tone'] = 'success') => setToast({ message, tone }), [])

  const refresh = useCallback(async () => {
    try {
      const current = await api<Survey[]>('/api/surveys')
      setSurveys(current)
      setOffline(false)
      setOfflineMessage('')
    } catch (caught) {
      if (caught instanceof OfflineError) {
        setOffline(true)
        setOfflineMessage(caught.message)
      }
      else throw caught
    } finally {
      setLoaded(true)
    }
  }, [])

  const refreshVision = useCallback(() => {
    api<VisionStatus>('/api/models/vision').then(setVision).catch(() => setVision(null))
  }, [])

  // Hash routing keeps the browser back button and shared links working.
  useEffect(() => {
    const onHash = () => setSection(sectionFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const anyJobActive = surveys.some((survey) => survey.videos.some((video) => video.latest_job?.status === 'queued' || video.latest_job?.status === 'processing'))

  // Poll quickly while analysis runs, slowly otherwise, and not at all in a hidden tab.
  useEffect(() => {
    const load = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => undefined)
    }
    load()
    const timer = window.setInterval(load, anyJobActive ? 1500 : offline ? 4000 : 10000)
    document.addEventListener('visibilitychange', load)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [refresh, anyJobActive, offline])

  useEffect(() => {
    refreshVision()
    const timer = window.setInterval(refreshVision, 30000)
    return () => window.clearInterval(timer)
  }, [refreshVision])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.tone === 'error' ? 7000 : 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => setElapsed((seconds) => seconds + 1), 1000)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream])

  const navigate = (next: Section) => {
    window.location.hash = next.toLowerCase()
    setSection(next)
    window.scrollTo({ top: 0 })
  }

  const selectedSurveyId = activeSurveyId && surveys.some((survey) => survey.id === activeSurveyId) ? activeSurveyId : surveys[0]?.id ?? null
  const activeSurvey = surveys.find((survey) => survey.id === selectedSurveyId) ?? null
  const videos = surveys.flatMap((survey) => survey.videos)
  const completedJobs = videos.filter((video) => video.latest_job?.status === 'completed')
  const trackedTotals = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const video of videos) {
      if (video.latest_job?.status !== 'completed') continue
      for (const [label, count] of Object.entries(video.latest_job.result?.unique_tracks_by_class ?? {})) totals[label] = (totals[label] ?? 0) + count
    }
    return totals
  }, [videos])
  const trackedTotal = Object.values(trackedTotals).reduce((sum, value) => sum + value, 0)

  const openSurvey = (id: string) => {
    setActiveSurveyId(id)
    navigate('Surveys')
  }

  const createSurvey = async (form: SurveyForm) => {
    const survey = await api<Survey>('/api/surveys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    })
    setCreating(false)
    setActiveSurveyId(survey.id)
    notify(`“${survey.name}” created. Add footage to begin.`)
    await refresh()
  }

  const uploadVideo = async (surveyId: string, file: File) => {
    if (file.size > 500 * 1024 * 1024) {
      notify(`${file.name} is ${formatBytes(file.size)}. The upload limit is 500 MB.`, 'error')
      return
    }
    setUpload({ name: file.name, progress: 0 })
    try {
      await uploadVideoFile(surveyId, file, (progress) => setUpload({ name: file.name, progress }))
      notify('Recording saved to this survey.')
      await refresh()
    } catch (caught) {
      notify(errorText(caught, 'Video upload failed.'), 'error')
    } finally {
      setUpload(null)
    }
  }

  const analyzeVideo = async (videoId: string) => {
    try {
      await api(`/api/videos/${videoId}/analyze`, { method: 'POST' })
      if (vision && !vision.ready) notify('Video analysis is not set up on this computer, so this run will fail. See Video analysis on the Overview page.', 'error')
      else notify('Analysis started. Progress updates here as frames are processed.')
      await refresh()
    } catch (caught) {
      notify(errorText(caught, 'Could not start analysis.'), 'error')
    }
  }

  const askDeleteVideo = (videoId: string, filename: string) => setConfirm({
    title: 'Delete this recording?',
    body: `“${filename}” and its analysis results will be permanently removed from this device.`,
    action: 'Delete recording',
    run: async () => {
      await api(`/api/videos/${videoId}`, { method: 'DELETE' })
      notify('Recording deleted.')
      await refresh()
    },
  })

  const askDeleteSurvey = (survey: Survey) => setConfirm({
    title: 'Delete this survey?',
    body: `“${survey.name}”${survey.videos.length ? ` and its ${survey.videos.length} recording${survey.videos.length === 1 ? '' : 's'}` : ''} will be permanently removed from this device.`,
    action: 'Delete survey',
    run: async () => {
      await api(`/api/surveys/${survey.id}`, { method: 'DELETE' })
      setActiveSurveyId(null)
      notify('Survey deleted.')
      await refresh()
    },
  })

  const stopCamera = () => {
    stream?.getTracks().forEach((track) => track.stop())
    setStream(null)
    setRecording(false)
    setCanRecord(false)
    setZoomRange(null)
    setCameraZoom(1)
  }

  const openCamera = async () => {
    if (stream) return stopCamera()
    if (!navigator.mediaDevices?.getUserMedia) {
      notify('Live camera needs HTTPS or localhost. Record with the phone camera app and upload the clip instead.', 'error')
      return
    }
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      setStream(camera)
      const videoTrack = camera.getVideoTracks()[0]
      const zoom = (videoTrack?.getCapabilities?.() as ZoomTrackCapabilities | undefined)?.zoom
      if (zoom) {
        const range = { ...zoom, step: zoom.step > 0 ? zoom.step : 0.1 }
        setZoomRange(range)
        setCameraZoom((videoTrack?.getSettings() as ZoomTrackSettings | undefined)?.zoom ?? range.min)
      }
      if (typeof MediaRecorder === 'undefined') {
        notify('This browser can preview the camera but cannot record. Use the phone camera app instead.', 'error')
        return
      }
      const types = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      const mimeType = types.find((type) => MediaRecorder.isTypeSupported(type))
      recorderRef.current = new MediaRecorder(camera, mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : {})
      setCanRecord(true)
    } catch (caught) {
      notify(`Could not open the camera: ${errorText(caught, 'permission denied')}`, 'error')
    }
  }

  const adjustCameraZoom = async (direction: -1 | 1) => {
    const track = stream?.getVideoTracks()[0]
    if (!track || !zoomRange) return
    const nextZoom = Math.min(zoomRange.max, Math.max(zoomRange.min, cameraZoom + direction * zoomRange.step))
    if (nextZoom === cameraZoom) return
    try {
      await track.applyConstraints({ advanced: [{ zoom: nextZoom } as MediaTrackConstraintSet] })
      setCameraZoom(nextZoom)
    } catch (caught) {
      notify(`Could not adjust zoom: ${errorText(caught, 'unsupported camera setting')}`, 'error')
    }
  }

  const toggleRecording = () => {
    const recorder = recorderRef.current
    if (!recorder) return
    if (recorder.state === 'recording') {
      recorder.stop()
      setRecording(false)
      return
    }
    if (!activeSurvey) {
      notify('Create a survey before recording.', 'error')
      setCreating(true)
      return
    }
    const targetSurveyId = activeSurvey.id
    chunksRef.current = []
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunksRef.current.push(event.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' })
      const extension = blob.type.includes('mp4') ? 'mp4' : 'webm'
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      void uploadVideo(targetSurveyId, new File([blob], `recording-${stamp}.${extension}`, { type: blob.type }))
    }
    setElapsed(0)
    recorder.start(1000)
    setRecording(true)
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="TRAFFIX MONITOR home" onClick={(event) => { event.preventDefault(); navigate('Overview') }}>
          <BrandMark />
          <span className="brand-name">TRAFFIX<small>Traffic intelligence</small></span>
        </a>
        <p className="nav-section-label">Monitor</p>
        <nav className="navigation" aria-label="Main navigation">
          {SECTIONS.map(({ name, icon }) => (
            <a key={name} aria-label={name} title={name} className={`nav-item${section === name ? ' active' : ''}`} href={`#${name.toLowerCase()}`} aria-current={section === name ? 'page' : undefined} onClick={(event) => { event.preventDefault(); navigate(name) }}>
              <span className="nav-icon"><Icon name={icon} /></span>
              <span className="nav-label">{name}</span>
              {name === 'Surveys' && surveys.length > 0 && <span className="nav-count">{surveys.length}</span>}
              {name === 'Capture' && recording && <span className="nav-rec" aria-label="Recording">REC</span>}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <ModelPill vision={vision} onClick={() => navigate('Overview')} />
          <div className={`system-status${offline ? ' offline' : ''}`}>
            <i />
            <span><b>{offline ? 'API offline' : 'Local system'}</b><small>{offline ? 'Reconnecting…' : 'Data stays on this device'}</small></span>
          </div>
          <div className="sidebar-foot">MONITOR <span>v0.3 · prototype</span></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <a href="#overview" onClick={(event) => { event.preventDefault(); navigate('Overview') }}>TRAFFIX</a>
            <Icon name="chevron" size={13} />
            <span>MONITOR</span>
            <Icon name="chevron" size={13} />
            <b aria-current="page">{section}</b>
          </nav>
          <div className="topbar-right">
            <nav className="app-switcher" aria-label="TRAFFIX applications">
              <a href={siteHref('monitor')} aria-current="page">MONITOR</a>
              <a href={siteHref('engineer')}>ENGINEER</a>
            </nav>
            <button className="button button-primary topbar-new" type="button" aria-label="New survey" onClick={() => setCreating(true)}><Icon name="plus" size={16} /><span>New survey</span></button>
            <ProfileMenu onManageUsers={() => { window.location.href = siteHref('engineer', '#users') }} onNotice={(message) => { notify(message); void refresh().catch(() => undefined) }} />
          </div>
        </header>

        {offline && (
          <div className="offline-banner" role="alert">
            <Icon name="wifiOff" size={18} />
            <span><b>TRAFFIX service unavailable.</b> {offlineMessage || 'Check the service connection.'}</span>
            <button className="button button-secondary button-small" type="button" onClick={() => void refresh().catch(() => undefined)}>Try again</button>
          </div>
        )}

        {section === 'Overview' && (
          <OverviewView
            loaded={loaded}
            surveys={surveys}
            videoCount={videos.length}
            completedCount={completedJobs.length}
            trackedTotal={trackedTotal}
            trackedTotals={trackedTotals}
            vision={vision}
            onRefreshVision={refreshVision}
            onCreate={() => setCreating(true)}
            onOpenSurvey={openSurvey}
            onNavigate={navigate}
          />
        )}

        {section === 'Surveys' && (
          <SurveysView
            loaded={loaded}
            surveys={surveys}
            activeSurvey={activeSurvey}
            vision={vision}
            user={user}
            onSelect={setActiveSurveyId}
            onCreate={() => setCreating(true)}
            onAddFootage={() => navigate('Capture')}
            onAnalyze={(id) => void analyzeVideo(id)}
            onDeleteVideo={askDeleteVideo}
            onDeleteSurvey={askDeleteSurvey}
          />
        )}

        {section === 'Capture' && (
          <section className="view">
            <PageHeading eyebrow="Field kit" title="Capture traffic" description="Record from this device or upload footage from a phone or camera. Each clip is saved to the selected survey." />
            <div className="capture-layout">
              <div className="panel capture-panel">
                <label className="survey-picker">
                  <span>Saving to survey</span>
                  {surveys.length ? (
                    <select value={selectedSurveyId ?? ''} onChange={(event) => setActiveSurveyId(event.target.value)} disabled={recording}>
                      {surveys.map((survey) => <option key={survey.id} value={survey.id}>{survey.name} — {survey.intersection}</option>)}
                    </select>
                  ) : <button className="button button-secondary" type="button" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> Create a survey first</button>}
                </label>

                <div className={`capture-preview${stream ? ' live' : ''}`}>
                  <video ref={(element) => { if (element && stream && element.srcObject !== stream) element.srcObject = stream }} autoPlay muted playsInline />
                  {!stream && (
                    <div className="preview-placeholder">
                      <span><Icon name="capture" size={26} /></span>
                      <b>Camera preview</b>
                      <small>Mount the phone high, steady and landscape, with every approach in view.</small>
                    </div>
                  )}
                  {recording && <div className="recording-badge" role="status"><i /> REC <b>{formatDuration(elapsed)}</b></div>}
                  {stream && zoomRange && (
                    <div className="camera-zoom" role="group" aria-label="Camera zoom">
                      <button type="button" aria-label="Zoom out" disabled={cameraZoom <= zoomRange.min} onClick={() => void adjustCameraZoom(-1)}><Icon name="zoomOut" size={16} /></button>
                      <span>{cameraZoom.toFixed(1)}×</span>
                      <button type="button" aria-label="Zoom in" disabled={cameraZoom >= zoomRange.max} onClick={() => void adjustCameraZoom(1)}><Icon name="zoomIn" size={16} /></button>
                    </div>
                  )}
                  <div className="preview-corners" aria-hidden="true"><i /><i /><i /><i /></div>
                </div>

                <div className="capture-actions">
                  <button className="button button-secondary" type="button" disabled={recording} onClick={() => void openCamera()}><Icon name={stream ? 'close' : 'capture'} size={16} />{stream ? 'Close camera' : 'Open camera'}</button>
                  <button className={`button button-record${recording ? ' recording' : ''}`} type="button" disabled={!canRecord || Boolean(upload)} onClick={toggleRecording}><i />{recording ? 'Stop & save' : 'Start recording'}</button>
                </div>

                <div className="divider"><span>or</span></div>

                <UploadZone
                  disabled={!activeSurvey || Boolean(upload)}
                  upload={upload}
                  onFile={(file) => activeSurvey ? void uploadVideo(activeSurvey.id, file) : setCreating(true)}
                />
              </div>

              <aside className="capture-tips">
                <h2>For reliable counts</h2>
                <ul>
                  <li><Icon name="check" size={15} /><span><b>Go high and wide.</b> An elevated view with every approach visible reduces vehicles hiding behind each other.</span></li>
                  <li><Icon name="check" size={15} /><span><b>Keep it still.</b> Use a tripod or mount; camera shake breaks object tracking.</span></li>
                  <li><Icon name="check" size={15} /><span><b>Record in daylight, 1080p.</b> Night and glare lower detection confidence.</span></li>
                  <li><Icon name="check" size={15} /><span><b>Split long sessions.</b> 15–30 minute clips upload and analyze faster than one large file.</span></li>
                </ul>
                <p className="capture-note"><Icon name="info" size={15} /><span>Live camera needs HTTPS or localhost. On a phone over local Wi-Fi, record with the camera app and upload the clip.</span></p>
              </aside>
            </div>
          </section>
        )}

        <footer className="page-footer"><span>TRAFFIX MONITOR · Evidence first</span><span>{storageNotice()}</span></footer>
      </main>

      {creating && <SurveyDialog onClose={() => setCreating(false)} onSubmit={createSurvey} />}
      {confirm && <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} onError={(message) => notify(message, 'error')} />}
      <div className="toast-region" aria-live="polite">
        {toast && <div className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}><Icon name={toast.tone === 'error' ? 'alert' : 'check'} size={17} /><span>{toast.message}</span><button type="button" aria-label="Dismiss" onClick={() => setToast(null)}><Icon name="close" size={14} /></button></div>}
      </div>
    </div>
  )
}

function PageHeading({ eyebrow, title, description, actions }: { eyebrow: string; title: ReactNode; description: string; actions?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-description">{description}</p>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  )
}

function ModelPill({ vision, onClick }: { vision: VisionStatus | null; onClick: () => void }) {
  const state = vision === null ? 'unknown' : vision.ready ? 'ready' : 'setup'
  return (
    <button className={`model-pill ${state}`} type="button" onClick={onClick}>
      <Icon name="cpu" size={16} />
      <span><b>Video analysis</b><small>{state === 'ready' ? 'Ready' : state === 'setup' ? 'Setup needed' : 'Status unavailable'}</small></span>
    </button>
  )
}

function OverviewView({ loaded, surveys, videoCount, completedCount, trackedTotal, trackedTotals, vision, onRefreshVision, onCreate, onOpenSurvey, onNavigate }: {
  loaded: boolean
  surveys: Survey[]
  videoCount: number
  completedCount: number
  trackedTotal: number
  trackedTotals: Record<string, number>
  vision: VisionStatus | null
  onRefreshVision: () => void
  onCreate: () => void
  onOpenSurvey: (id: string) => void
  onNavigate: (section: Section) => void
}) {
  const recent = surveys.slice(0, 5)
  const mix = Object.entries(trackedTotals).sort((a, b) => b[1] - a[1])
  return (
    <section className="view">
      <PageHeading
        eyebrow="Field intelligence"
        title={<>See the whole <span>intersection.</span></>}
        description="Turn field footage into a clear, evidence-backed picture of how your streets move."
        actions={<button className="button button-secondary" type="button" onClick={() => onNavigate('Capture')}><Icon name="upload" size={16} /> Add footage</button>}
      />

      <div className="metric-grid">
        <Metric icon="surveys" label="Field surveys" value={surveys.length} detail="Observation sessions" onClick={() => onNavigate('Surveys')} />
        <Metric icon="video" label="Recordings" value={videoCount} detail="Captured or uploaded" onClick={() => onNavigate('Surveys')} />
        <Metric icon="chart" label="Analyses complete" value={completedCount} detail={videoCount ? `${videoCount - completedCount} recording${videoCount - completedCount === 1 ? '' : 's'} not analyzed` : 'Run on this device'} />
        <Metric icon="pulse" label="Road users tracked" value={trackedTotal} detail="Across latest analyses" accent>
          {mix.length > 0 && <span className="mix-bar" aria-hidden="true">{mix.map(([label, count]) => <i key={label} style={{ flexGrow: count, background: classColor(label) }} />)}</span>}
        </Metric>
      </div>

      <div className="overview-grid">
        <div className="panel">
          <div className="panel-heading">
            <div><p className="eyebrow">Your workspace</p><h2>Recent surveys</h2></div>
            {surveys.length > 0 && <button className="text-button" type="button" onClick={() => onNavigate('Surveys')}>View all <Icon name="arrow" size={14} /></button>}
          </div>
          {!loaded ? <SkeletonRows /> : recent.length === 0 ? (
            <EmptyState icon="surveys" title="No surveys yet" body="A survey groups the footage for one intersection and time period. Create one to get started." action={<button className="button button-primary" type="button" onClick={onCreate}><Icon name="plus" size={16} /> Create first survey</button>} />
          ) : (
            <ul className="recent-list">
              {recent.map((survey) => {
                const analyzed = survey.videos.filter((video) => video.latest_job?.status === 'completed').length
                const running = survey.videos.some((video) => video.latest_job?.status === 'queued' || video.latest_job?.status === 'processing')
                return (
                  <li key={survey.id}>
                    <button type="button" onClick={() => onOpenSurvey(survey.id)}>
                      <span className="recent-icon"><Icon name="pin" size={17} /></span>
                      <span className="recent-copy"><strong>{survey.name}</strong><small>{survey.intersection}{survey.location ? ` · ${survey.location}` : ''} · by {survey.created_by?.display_name ?? 'Unassigned'}</small></span>
                      <span className="recent-meta">
                        {running ? <span className="status-chip processing"><i />Analyzing</span> : survey.videos.length ? <span className={`status-chip ${analyzed === survey.videos.length ? 'completed' : 'idle'}`}><i />{analyzed}/{survey.videos.length} analyzed</span> : <span className="status-chip idle"><i />No footage</span>}
                        <time>{formatRelative(survey.created_at)}</time>
                      </span>
                      <Icon name="chevron" size={16} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <ModelStatusCard vision={vision} onRefresh={onRefreshVision} />
      </div>

      <div className="pipeline-card panel">
        <div className="panel-heading"><div><p className="eyebrow">The MONITOR pipeline</p><h2>From observation to evidence</h2></div><span className="tag">V1 foundation</span></div>
        <ol className="pipeline-steps">
          {[
            { icon: 'capture' as const, title: 'Capture', text: 'Phone or video file', state: 'live' },
            { icon: 'pulse' as const, title: 'Detect & track', text: 'Every road user, frame by frame', state: vision?.ready ? 'live' : 'setup' },
            { icon: 'chart' as const, title: 'Traffic insight', text: 'Class counts & arrivals', state: 'live' },
            { icon: 'arrow' as const, title: 'Engineering', text: 'Turning movements & simulation', state: 'next' },
          ].map((step, index) => (
            <li key={step.title} className={`pipeline-step ${step.state}`}>
              <span className="pipeline-icon"><Icon name={step.icon} size={18} /></span>
              <span><small>0{index + 1}</small><b>{step.title}</b><span>{step.text}</span></span>
              <em>{step.state === 'live' ? 'Available' : step.state === 'setup' ? 'Needs model' : 'Planned'}</em>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

function ModelStatusCard({ vision, onRefresh }: { vision: VisionStatus | null; onRefresh: () => void }) {
  return (
    <div className={`panel model-card ${vision?.ready ? 'ready' : 'setup'}`}>
      <div className="panel-heading">
        <div><p className="eyebrow">On this device</p><h2>Video analysis</h2></div>
        <button className="icon-button" type="button" aria-label="Check video analysis status again" title="Check again" onClick={onRefresh}><Icon name="refresh" size={16} /></button>
      </div>
      {vision === null ? (
        <p className="model-problem">Status is unavailable while the API is offline.</p>
      ) : (
        <>
          <div className="model-state">
            <span className="model-state-icon"><Icon name={vision.ready ? 'check' : 'alert'} size={18} /></span>
            <span><b>{vision.ready ? 'Ready to analyze' : 'Setup needed'}</b><small>{vision.ready ? 'Recordings are analyzed on this computer.' : 'Video analysis is not installed on this computer yet.'}</small></span>
          </div>
          <dl className="model-settings">
            <div><dt>Min. confidence</dt><dd>{Math.round(vision.settings.confidence * 100)}%</dd></div>
            <div><dt>Sampling</dt><dd>{vision.settings.target_fps} fps</dd></div>
            <div><dt>Track must last</dt><dd>{vision.settings.min_track_frames} frames</dd></div>
            <div><dt>Input size</dt><dd>{vision.settings.image_size === 'auto' ? 'Auto' : `${vision.settings.image_size}px`}</dd></div>
          </dl>
          {!vision.ready && <p className="model-help">Ask whoever looks after this TRAFFIX install to set up video analysis. The steps are in the README under “Video analysis”.</p>}
        </>
      )}
    </div>
  )
}

function Metric({ icon, label, value, detail, accent, onClick, children }: { icon: IconName; label: string; value: number; detail: string; accent?: boolean; onClick?: () => void; children?: ReactNode }) {
  const body = (
    <>
      <span className="metric-top"><span>{label}</span><Icon name={icon} size={17} /></span>
      <strong>{value.toLocaleString()}</strong>
      <small>{detail}</small>
      {children}
    </>
  )
  return onClick
    ? <button className={`metric-card interactive${accent ? ' accent' : ''}`} type="button" onClick={onClick}>{body}</button>
    : <div className={`metric-card${accent ? ' accent' : ''}`}>{body}</div>
}

function SurveysView({ loaded, surveys, activeSurvey, vision, user, onSelect, onCreate, onAddFootage, onAnalyze, onDeleteVideo, onDeleteSurvey }: {
  loaded: boolean
  surveys: Survey[]
  activeSurvey: Survey | null
  vision: VisionStatus | null
  user: Account
  onSelect: (id: string) => void
  onCreate: () => void
  onAddFootage: () => void
  onAnalyze: (videoId: string) => void
  onDeleteVideo: (videoId: string, filename: string) => void
  onDeleteSurvey: (survey: Survey) => void
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [showDetailOnMobile, setShowDetailOnMobile] = useState(false)
  const filtered = surveys.filter((survey) => {
    const needle = query.trim().toLowerCase()
    return !needle || [survey.name, survey.intersection, survey.location, survey.camera_position].some((value) => value.toLowerCase().includes(needle))
  })
  const pageCount = Math.max(1, Math.ceil(filtered.length / SURVEY_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visible = filtered.slice((currentPage - 1) * SURVEY_PAGE_SIZE, currentPage * SURVEY_PAGE_SIZE)
  const tracked = activeSurvey?.videos.reduce((sum, video) => sum + Object.values(video.latest_job?.status === 'completed' ? video.latest_job.result?.unique_tracks_by_class ?? {} : {}).reduce((a, b) => a + b, 0), 0) ?? 0

  if (loaded && surveys.length === 0) {
    return (
      <section className="view">
        <PageHeading eyebrow="Your workspace" title="Surveys" description="Each survey groups the footage and analysis for one intersection and observation period." />
        <div className="panel"><EmptyState icon="surveys" title="No surveys yet" body="Create a field survey, then record or upload intersection footage to analyze." action={<button className="button button-primary" type="button" onClick={onCreate}><Icon name="plus" size={16} /> Create first survey</button>} /></div>
      </section>
    )
  }

  return (
    <section className="view">
      <PageHeading eyebrow="Your workspace" title="Surveys" description="Each survey groups the footage and analysis for one intersection and observation period." />
      <div className={`surveys-layout${showDetailOnMobile ? ' show-detail' : ''}`}>
        <div className="panel survey-list-panel">
          <label className="search-field">
            <Icon name="search" size={16} />
            <input type="search" value={query} placeholder="Search surveys" aria-label="Search surveys" onChange={(event) => { setQuery(event.target.value); setPage(1) }} />
          </label>
          {!loaded ? <SkeletonRows /> : visible.length === 0 ? <p className="list-empty">No surveys match “{query}”.</p> : (
            <ul className="survey-list">
              {visible.map((survey) => {
                const running = survey.videos.some((video) => video.latest_job?.status === 'queued' || video.latest_job?.status === 'processing')
                return (
                  <li key={survey.id}>
                    <button type="button" className={survey.id === activeSurvey?.id ? 'selected' : ''} aria-pressed={survey.id === activeSurvey?.id} onClick={() => { onSelect(survey.id); setShowDetailOnMobile(true) }}>
                      <strong>{survey.name}</strong>
                      <small>{survey.intersection}</small>
                      <span className="survey-list-meta">
                        <span><Icon name="video" size={13} />{survey.videos.length}</span>
                        {running && <span className="status-chip processing"><i />Analyzing</span>}
                        <time>{formatDate(survey.created_at)}</time>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {pageCount > 1 && (
            <nav className="pagination" aria-label="Survey pages">
              <button type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><Icon name="back" size={16} /></button>
              <span>{currentPage} / {pageCount}</span>
              <button type="button" aria-label="Next page" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}><Icon name="chevron" size={16} /></button>
            </nav>
          )}
        </div>

        {activeSurvey && (
          <div className="survey-detail">
            <button className="text-button mobile-back" type="button" onClick={() => setShowDetailOnMobile(false)}><Icon name="back" size={15} /> All surveys</button>
            <div className="panel survey-summary">
              <div className="survey-summary-head">
                <div>
                  <h2>{activeSurvey.name}</h2>
                  <p><Icon name="pin" size={14} />{activeSurvey.intersection}{activeSurvey.location ? ` · ${activeSurvey.location}` : ''}</p>
                </div>
                <div className="survey-summary-actions">
                  <button className="button button-primary button-small" type="button" onClick={onAddFootage}><Icon name="upload" size={15} /> Add footage</button>
                  {canDelete(user, activeSurvey.created_by?.id) && <button className="icon-button danger" type="button" aria-label="Delete survey" title="Delete survey" onClick={() => onDeleteSurvey(activeSurvey)}><Icon name="trash" size={16} /></button>}
                </div>
              </div>
              <dl className="survey-facts">
                <div><dt>Created</dt><dd>{formatDate(activeSurvey.created_at)}</dd></div>
                <div><dt>Recorded by</dt><dd>{activeSurvey.created_by?.display_name ?? 'Unassigned'}</dd></div>
                <div><dt>Camera position</dt><dd>{activeSurvey.camera_position || 'Not recorded'}</dd></div>
                <div><dt>Recordings</dt><dd>{activeSurvey.videos.length}</dd></div>
                <div><dt>Road users tracked</dt><dd>{tracked.toLocaleString()}</dd></div>
              </dl>
            </div>

            {activeSurvey.videos.length === 0 ? (
              <div className="panel"><EmptyState icon="video" title="No footage yet" body="Record with this device’s camera or upload a clip from a phone." action={<button className="button button-primary" type="button" onClick={onAddFootage}><Icon name="upload" size={16} /> Add footage</button>} /></div>
            ) : (
              <div className="video-list">
                {activeSurvey.videos.map((video) => (
                  <VideoCard key={video.id} video={video} vision={vision} canDelete={canDelete(user, video.uploaded_by?.id)} onAnalyze={() => onAnalyze(video.id)} onDelete={() => onDeleteVideo(video.id, video.filename)} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function UploadZone({ disabled, upload, onFile }: { disabled: boolean; upload: { name: string; progress: number } | null; onFile: (file: File) => void }) {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  if (upload) {
    const percent = Math.round(upload.progress * 100)
    return (
      <div className="upload-zone uploading" role="status">
        <span className="upload-icon"><Icon name="upload" size={18} /></span>
        <span className="upload-copy"><b>{upload.name}</b><small>{percent < 100 ? `Uploading… ${percent}%` : 'Saving…'}</small><span className="progress-track"><span style={{ width: `${percent}%` }} /></span></span>
      </div>
    )
  }
  return (
    <label
      className={`upload-zone${dragging ? ' dragging' : ''}${disabled ? ' disabled' : ''}`}
      onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        const file = event.dataTransfer.files[0]
        if (file && !disabled) onFile(file)
      }}
    >
      <span className="upload-icon"><Icon name="upload" size={18} /></span>
      <span className="upload-copy"><b>{dragging ? 'Drop to upload' : 'Upload a video'}</b><small>Drag a file here or browse · MP4, MOV, WEBM, MKV, AVI · up to 500 MB</small></span>
      <span className="browse">Browse</span>
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,.mkv,.avi"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onFile(file)
          if (inputRef.current) inputRef.current.value = ''
        }}
      />
    </label>
  )
}

function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const target = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLElement>('input, button')
    target?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab' || !ref.current) return
      const focusable = ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select, textarea')
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      previous?.focus()
    }
  }, [onClose])
  return ref
}

function SurveyDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (form: SurveyForm) => Promise<void> }) {
  const [form, setForm] = useState<SurveyForm>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ref = useDialog(onClose)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onSubmit(form)
    } catch (caught) {
      setError(errorText(caught, 'Could not create the survey.'))
      setBusy(false)
    }
  }
  const field = (key: keyof SurveyForm) => ({ value: form[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) })
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="survey-dialog-title" ref={ref}>
        <form onSubmit={(event) => void submit(event)}>
          <div className="dialog-top">
            <div><p className="eyebrow">Start an observation</p><h2 id="survey-dialog-title">New field survey</h2></div>
            <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button>
          </div>
          <p className="dialog-intro">Name the observation and the intersection. You can add footage straight after.</p>
          <label className="field-label">Survey name<input data-autofocus required minLength={2} maxLength={120} placeholder="e.g. Weekday morning peak" {...field('name')} /></label>
          <label className="field-label">Intersection<input required minLength={2} maxLength={160} placeholder="e.g. Samora Machel Ave & Second St" {...field('intersection')} /></label>
          <div className="form-row">
            <label className="field-label">City / location<input maxLength={200} placeholder="Harare, Zimbabwe" {...field('location')} /></label>
            <label className="field-label">Camera position <span className="optional">optional</span><input maxLength={120} placeholder="e.g. North-west corner, 2nd floor" {...field('camera_position')} /></label>
          </div>
          {error && <p className="inline-alert error" role="alert"><Icon name="alert" size={16} />{error}</p>}
          <div className="dialog-actions">
            <button className="button button-secondary" type="button" onClick={onClose}>Cancel</button>
            <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create survey'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function ConfirmDialog({ confirm, onClose, onError }: { confirm: Confirm; onClose: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false)
  const ref = useDialog(onClose)
  const run = async () => {
    setBusy(true)
    try {
      await confirm.run()
      onClose()
    } catch (caught) {
      onError(errorText(caught, 'That did not work.'))
      setBusy(false)
    }
  }
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="dialog dialog-small" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body" ref={ref}>
        <span className="confirm-icon"><Icon name="trash" size={20} /></span>
        <h2 id="confirm-title">{confirm.title}</h2>
        <p id="confirm-body" className="dialog-intro">{confirm.body} This cannot be undone.</p>
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" data-autofocus onClick={onClose}>Cancel</button>
          <button className="button button-danger" type="button" disabled={busy} onClick={() => void run()}>{busy ? 'Deleting…' : confirm.action}</button>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={22} /></span>
      <b>{title}</b>
      <p>{body}</p>
      {action}
    </div>
  )
}

function SkeletonRows() {
  return <div className="skeleton-rows" aria-label="Loading">{[0, 1, 2].map((row) => <span key={row} />)}</div>
}


export default App
