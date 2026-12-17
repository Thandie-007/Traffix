import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api, type Detections } from './api'
import { classColor, classLabel, formatDuration } from './format'
import { Icon } from './Icon'

const GRID_COLUMNS = 8
const GRID_ROWS = 6
/** How long a box keeps its "counted" highlight after the track is counted. */
const COUNTED_FLASH_SECONDS = 1

type FrameBoxes = Detections['frames'][number]

/** Last analyzed frame at or before `time`, or null if the nearest one is too old. */
function frameAt(frames: FrameBoxes[], time: number, maxGap: number): FrameBoxes | null {
  let low = 0
  let high = frames.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (frames[mid].t <= time + 0.001) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  if (found < 0) return null
  return time - frames[found].t <= maxGap ? frames[found] : null
}

/** The part of the <video> box the picture fills (object-fit: contain). */
function contentRect(video: HTMLVideoElement) {
  const boxW = video.clientWidth
  const boxH = video.clientHeight
  const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : boxW / Math.max(1, boxH)
  let width = boxW
  let height = boxW / ratio
  if (height > boxH) {
    height = boxH
    width = boxH * ratio
  }
  return { x: (boxW - width) / 2, y: (boxH - height) / 2, width, height }
}

function cellName(column: number, row: number) {
  return `${String.fromCharCode(65 + column)}${row + 1}`
}

export function DetectionPlayer({ videoId, jobId, hasDetections }: { videoId: string; jobId?: string; hasDetections: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [data, setData] = useState<Detections | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showGrid, setShowGrid] = useState(true)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [focusTrack, setFocusTrack] = useState<number | null>(null)
  const [hud, setHud] = useState({ time: 0, frame: null as number | null, onScreen: 0, countedSoFar: 0 })

  useEffect(() => {
    if (!jobId || !hasDetections) return
    let cancelled = false
    api<Detections>(`/api/jobs/${jobId}/detections`)
      .then((payload) => { if (!cancelled) setData(payload) })
      .catch((reason: Error) => { if (!cancelled) setError(reason.message) })
    return () => { cancelled = true }
  }, [jobId, hasDetections])

  const classes = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const track of Object.values(data?.tracks ?? {})) counts[track.label] = (counts[track.label] ?? 0) + 1
    return Object.entries(counts).sort((a, b) => b[1] - a[1])
  }, [data])

  const countedTracks = useMemo(() => {
    return Object.entries(data?.tracks ?? {})
      .map(([id, track]) => ({ id: Number(id), ...track }))
      .filter((track) => !hidden.has(track.label))
      .sort((a, b) => a.counted_at - b.counted_at)
  }, [data, hidden])

  // Draw boxes and grid in step with the video, including while paused or seeking.
  useEffect(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    let raf = 0
    let lastKey = ''

    const draw = () => {
      raf = requestAnimationFrame(draw)
      const rect = contentRect(video)
      const dpr = window.devicePixelRatio || 1
      const time = video.currentTime
      const current = data ? frameAt(data.frames, time, data.sample_seconds * 1.5) : null
      const key = `${time}|${video.clientWidth}x${video.clientHeight}|${showBoxes}|${showGrid}|${[...hidden].join()}|${focusTrack}|${current?.frame}`
      if (key === lastKey) return
      lastKey = key

      if (canvas.width !== Math.round(video.clientWidth * dpr) || canvas.height !== Math.round(video.clientHeight * dpr)) {
        canvas.width = Math.round(video.clientWidth * dpr)
        canvas.height = Math.round(video.clientHeight * dpr)
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, video.clientWidth, video.clientHeight)

      if (showGrid) {
        ctx.strokeStyle = 'rgba(255,255,255,0.28)'
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        for (let c = 1; c < GRID_COLUMNS; c += 1) {
          const x = Math.round(rect.x + (rect.width * c) / GRID_COLUMNS) + 0.5
          ctx.moveTo(x, rect.y)
          ctx.lineTo(x, rect.y + rect.height)
        }
        for (let r = 1; r < GRID_ROWS; r += 1) {
          const y = Math.round(rect.y + (rect.height * r) / GRID_ROWS) + 0.5
          ctx.moveTo(rect.x, y)
          ctx.lineTo(rect.x + rect.width, y)
        }
        ctx.stroke()
        ctx.setLineDash([])
        ctx.font = '600 10px ui-monospace, Consolas, monospace'
        ctx.fillStyle = 'rgba(255,255,255,0.55)'
        for (let c = 0; c < GRID_COLUMNS; c += 1) {
          for (let r = 0; r < GRID_ROWS; r += 1) {
            ctx.fillText(cellName(c, r), rect.x + (rect.width * c) / GRID_COLUMNS + 4, rect.y + (rect.height * r) / GRID_ROWS + 12)
          }
        }
      }

      let onScreen = 0
      if (data && current && showBoxes) {
        ctx.font = '600 11px ui-monospace, Consolas, monospace'
        ctx.textBaseline = 'top'
        for (const [trackId, x1, y1, x2, y2, confidence] of current.boxes) {
          const track = data.tracks[String(trackId)]
          if (!track || hidden.has(track.label)) continue
          onScreen += 1
          const left = rect.x + x1 * rect.width
          const top = rect.y + y1 * rect.height
          const w = (x2 - x1) * rect.width
          const h = (y2 - y1) * rect.height
          const color = classColor(track.label)
          const justCounted = time >= track.counted_at && time - track.counted_at < COUNTED_FLASH_SECONDS
          const focused = focusTrack === trackId
          const dimmed = focusTrack !== null && !focused

          ctx.globalAlpha = dimmed ? 0.35 : 1
          if (justCounted || focused) {
            ctx.fillStyle = `${color}40`
            ctx.fillRect(left, top, w, h)
          }
          ctx.strokeStyle = focused ? '#ffffff' : color
          ctx.lineWidth = justCounted || focused ? 3 : 1.5
          ctx.strokeRect(left, top, w, h)

          const tag = `#${trackId} ${track.label} ${Math.round(confidence * 100)}%${justCounted ? ' · COUNTED' : ''}`
          const tagWidth = ctx.measureText(tag).width + 8
          const tagTop = top - 16 >= rect.y ? top - 16 : top + h
          ctx.fillStyle = justCounted ? '#ffffff' : color
          ctx.fillRect(left, tagTop, tagWidth, 15)
          ctx.fillStyle = justCounted ? color : '#ffffff'
          ctx.fillText(tag, left + 4, tagTop + 2)
          ctx.globalAlpha = 1
        }
      }

      let countedSoFar = 0
      if (data) {
        for (const track of Object.values(data.tracks)) {
          if (!hidden.has(track.label) && track.counted_at <= time) countedSoFar += 1
        }
      }
      setHud({ time, frame: current?.frame ?? null, onScreen, countedSoFar })
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [data, showBoxes, showGrid, hidden, focusTrack])

  const toggleClass = (label: string) => {
    setHidden((previous) => {
      const next = new Set(previous)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  const jumpTo = (trackId: number, seconds: number) => {
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = seconds
    setFocusTrack(trackId)
  }

  const totalVisible = countedTracks.length

  return (
    <div className="detection-player">
      <div className="detection-stage">
        <video ref={videoRef} className="video-player" src={`/api/videos/${videoId}/file`} controls autoPlay muted playsInline preload="metadata" />
        <canvas ref={canvasRef} className="detection-canvas" aria-hidden="true" />
        {data && (
          <div className="detection-hud" aria-live="off">
            <span><b>{formatDuration(Math.floor(hud.time))}.{Math.floor((hud.time % 1) * 10)}</b>{hud.frame !== null ? ` · frame ${hud.frame.toLocaleString()}` : ''}</span>
            <span>{hud.onScreen} in view</span>
            <span><b>{hud.countedSoFar}</b> / {totalVisible} counted</span>
          </div>
        )}
      </div>

      <div className="detection-toolbar" role="toolbar" aria-label="Overlay options">
        <button type="button" className={`overlay-toggle ${showBoxes ? 'on' : ''}`} aria-pressed={showBoxes} onClick={() => setShowBoxes(!showBoxes)} disabled={!data}>
          <Icon name="video" size={14} /> Boxes
        </button>
        <button type="button" className={`overlay-toggle ${showGrid ? 'on' : ''}`} aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>
          <Icon name="overview" size={14} /> Grid
        </button>
        {classes.length > 0 && <span className="toolbar-divider" aria-hidden="true" />}
        {classes.map(([label, count]) => {
          const on = !hidden.has(label)
          return (
            <button key={label} type="button" className={`class-filter ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => toggleClass(label)} style={{ '--chip': classColor(label) } as CSSProperties}>
              <i />{classLabel(label)} <b>{count}</b>
            </button>
          )
        })}
        {hidden.size > 0 && <button type="button" className="overlay-reset" onClick={() => setHidden(new Set())}>Show all</button>}
      </div>

      {!hasDetections && <p className="detection-note"><Icon name="info" size={14} />Boxes are saved for new analyses only. Select <b>Analyze again</b> to see each counted vehicle on the video.</p>}
      {error && <p className="detection-note error"><Icon name="alert" size={14} />{error}</p>}

      {data && countedTracks.length > 0 && (
        <details className="counted-list">
          <summary>Counted road users ({countedTracks.length}) — select one to jump to the moment it was counted</summary>
          <ol>
            {countedTracks.map((track) => (
              <li key={track.id}>
                <button type="button" className={focusTrack === track.id ? 'active' : ''} onClick={() => jumpTo(track.id, track.counted_at)}>
                  <i style={{ background: classColor(track.label) }} />
                  <span className="counted-id">#{track.id}</span>
                  <span>{track.label}</span>
                  <span className="counted-time">{formatDuration(track.counted_at)}</span>
                  <span className="counted-confidence">{Math.round(track.confidence * 100)}%</span>
                </button>
              </li>
            ))}
          </ol>
          {focusTrack !== null && <button type="button" className="overlay-reset" onClick={() => setFocusTrack(null)}>Clear highlight</button>}
        </details>
      )}
    </div>
  )
}
