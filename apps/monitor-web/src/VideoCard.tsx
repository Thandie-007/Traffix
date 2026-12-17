import { useState } from 'react'
import type { AnalysisResult, Video, VisionStatus } from './api'
import { classColor, classLabel, formatBytes, formatDuration, formatRelative } from './format'
import { Icon } from './Icon'
import { DetectionPlayer } from './DetectionPlayer'

function ClassBreakdown({ result }: { result: AnalysisResult }) {
  const entries = Object.entries(result.unique_tracks_by_class ?? {}).sort((a, b) => b[1] - a[1])
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  const max = Math.max(1, ...entries.map(([, count]) => count))
  if (!entries.length) {
    return <p className="result-empty">No road users were tracked long enough to count. Check the camera angle, lighting and minimum confidence.</p>
  }
  return (
    <div className="class-breakdown">
      <div className="result-total"><strong>{total.toLocaleString()}</strong><span>road users tracked</span></div>
      <ul className="class-bars">
        {entries.map(([label, count]) => {
          const confidence = result.mean_confidence_by_class?.[label]
          return (
            <li key={label}>
              <span className="class-name"><i style={{ background: classColor(label) }} />{classLabel(label)}</span>
              <span className="class-track"><span style={{ width: `${(count / max) * 100}%`, background: classColor(label) }} /></span>
              <span className="class-count">{count.toLocaleString()}</span>
              <span className="class-confidence" title="Mean detection confidence for this class">{confidence ? `${Math.round(confidence * 100)}%` : '—'}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Timeline({ result }: { result: AnalysisResult }) {
  const timeline = result.timeline
  if (!timeline?.bin_seconds || timeline.bins.length < 2) return null
  const binSeconds = timeline.bin_seconds
  const totals = timeline.bins.map((bin) => Object.values(bin).reduce((sum, value) => sum + value, 0))
  const max = Math.max(1, ...totals)
  const peak = totals.indexOf(max)
  return (
    <div className="timeline">
      <div className="timeline-heading">
        <span>Arrivals over time</span>
        <small>Peak {formatDuration(peak * binSeconds)}–{formatDuration((peak + 1) * binSeconds)} · {max} new</small>
      </div>
      <div className="timeline-bars" role="img" aria-label={`New road users per ${binSeconds}-second interval. Peak of ${max} at ${formatDuration(peak * binSeconds)}.`}>
        {timeline.bins.map((bin, index) => {
          const breakdown = Object.entries(bin).map(([label, value]) => `${value} ${label}`).join(', ') || 'none'
          return (
            <span key={index} title={`${formatDuration(index * binSeconds)}–${formatDuration((index + 1) * binSeconds)}: ${breakdown}`}>
              {Object.entries(bin).map(([label, value]) => (
                <i key={label} style={{ height: `${(value / max) * 100}%`, background: classColor(label) }} />
              ))}
            </span>
          )
        })}
      </div>
      <div className="timeline-axis"><span>0:00</span><span>{formatDuration(timeline.bins.length * binSeconds)}</span></div>
    </div>
  )
}

/** Setup errors from the API name packages and config paths; users get a plain message instead. */
function friendlyError(error: string | null | undefined): string {
  if (!error) return 'Analysis failed.'
  if (/TRAFFIX_MODEL_PATH|requirements-vision|dependencies|weights|not configured/i.test(error)) {
    return 'Video analysis is not set up on this computer yet. Ask whoever looks after this TRAFFIX install to set it up, then try again.'
  }
  return error
}

function RunDetails({ result }: { result: AnalysisResult }) {
  const items: [string, string][] = []
  if (result.video?.duration_seconds) items.push(['Duration', formatDuration(result.video.duration_seconds)])
  if (result.video?.width) items.push(['Resolution', `${result.video.width}×${result.video.height}`])
  if (result.video?.frames_analyzed) items.push(['Frames analyzed', result.video.frames_analyzed.toLocaleString()])
  if (result.processing_seconds !== undefined) items.push(['Processing time', `${formatDuration(result.processing_seconds)}`])
  if (result.model?.confidence !== undefined) items.push(['Min. confidence', `${Math.round(result.model.confidence * 100)}%`])
  if (result.model?.image_size !== undefined) items.push(['Input size', `${result.model.image_size}px${result.model.image_size_mode === 'auto' ? ' (auto)' : ''}`])
  if (result.discarded_short_tracks !== undefined) items.push(['Short tracks ignored', String(result.discarded_short_tracks)])
  if (!items.length) return null
  return <dl className="run-details">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

export function VideoCard({ video, vision, canDelete, onAnalyze, onDelete }: {
  video: Video
  vision: VisionStatus | null
  canDelete: boolean
  onAnalyze: () => void
  onDelete: () => void
}) {
  const [playing, setPlaying] = useState(false)
  const job = video.latest_job
  const active = job?.status === 'queued' || job?.status === 'processing'
  const progress = Math.round((job?.progress ?? 0) * 100)

  return (
    <article className="video-card">
      <header className="video-card-head">
        <span className="video-thumb"><Icon name="video" size={18} /></span>
        <span className="video-meta">
          <strong title={video.filename}>{video.filename}</strong>
          <small>{formatBytes(video.size_bytes)} · added {formatRelative(video.uploaded_at)} by {video.uploaded_by?.display_name ?? 'Unassigned'}</small>
        </span>
        <span className="video-actions">
          <button className="icon-button" type="button" aria-label={playing ? 'Hide video player' : 'Play video'} title={playing ? 'Hide player' : 'Play video'} aria-pressed={playing} onClick={() => setPlaying(!playing)}><Icon name={playing ? 'close' : 'play'} size={16} /></button>
          {canDelete && <button className="icon-button danger" type="button" aria-label={`Delete ${video.filename}`} title={active ? 'Wait for analysis to finish' : 'Delete video'} disabled={active} onClick={onDelete}><Icon name="trash" size={16} /></button>}
        </span>
      </header>

      {playing && (job?.status === 'completed'
        ? <DetectionPlayer videoId={video.id} jobId={job.id} hasDetections={Boolean(job.result?.detections_available)} />
        : <video className="video-player" src={`/api/videos/${video.id}/file`} controls autoPlay muted playsInline preload="metadata" />)}

      {active && (
        <div className="job-progress" role="status">
          <div className="job-progress-label"><span className="status-chip processing"><i />{job.status === 'queued' ? 'Queued' : 'Analyzing'}</span><b>{progress}%</b></div>
          <div className="progress-track" aria-hidden="true"><span style={{ width: `${Math.max(progress, 3)}%` }} /></div>
        </div>
      )}

      {job?.status === 'completed' && job.result && (
        <div className="analysis-result">
          <ClassBreakdown result={job.result} />
          <Timeline result={job.result} />
          <RunDetails result={job.result} />
          <p className="measurement-note"><Icon name="info" size={14} />{job.result.measurement_note ?? 'Unique tracked objects; not validated traffic counts.'}</p>
        </div>
      )}

      {job?.status === 'failed' && <div className="inline-alert error" role="alert"><Icon name="alert" size={16} /><span>{friendlyError(job.error)}</span></div>}

      {!active && (
        <footer className="video-card-foot">
          {!job && vision && !vision.ready && <span className="hint"><Icon name="cpu" size={14} /> Video analysis not set up yet</span>}
          {job?.status === 'completed' && job.updated_at && <span className="hint"><Icon name="check" size={14} /> Analyzed {formatRelative(job.updated_at)}{job.requested_by ? ` · run by ${job.requested_by.display_name}` : ''}</span>}
          <button className={`button ${job ? 'button-secondary' : 'button-primary'} button-small`} type="button" onClick={onAnalyze}>
            <Icon name={job ? 'refresh' : 'pulse'} size={15} />
            {job?.status === 'failed' ? 'Retry analysis' : job ? 'Analyze again' : 'Analyze video'}
          </button>
        </footer>
      )}
    </article>
  )
}
