import { notifyUnauthorized } from '../../../shared/auth'

/** Who did something. Null for work recorded before profiles existed. */
export type PersonRef = { id: string; first_names: string; surname: string; display_name: string; initials: string } | null

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed'

export type AnalysisResult = {
  video?: {
    width?: number
    height?: number
    fps?: number | null
    duration_seconds?: number | null
    frames_analyzed?: number
  }
  unique_tracks_by_class?: Record<string, number>
  mean_confidence_by_class?: Record<string, number>
  discarded_short_tracks?: number
  timeline?: { bin_seconds: number | null; bins: Record<string, number>[] }
  model?: {
    file?: string
    tracker?: string
    frame_stride?: number
    confidence?: number
    target_fps?: number
    min_track_frames?: number
    image_size?: number
    image_size_mode?: 'auto' | 'fixed'
  }
  processing_seconds?: number
  measurement_note?: string
  /** True when per-frame boxes were saved (GET /api/jobs/{id}/detections). */
  detections_available?: boolean
}

/** Per-frame boxes of counted road users. Coordinates are fractions of the frame. */
export type Detections = {
  version: number
  width: number
  height: number
  sample_seconds: number
  tracks: Record<string, { label: string; first_seen: number; counted_at: number; frames: number; confidence: number }>
  frames: { t: number; frame: number; boxes: [track: number, x1: number, y1: number, x2: number, y2: number, confidence: number][] }[]
}

export type Job = {
  id: string
  status: JobStatus
  progress?: number | null
  result: AnalysisResult | null
  error?: string | null
  created_at?: string
  updated_at?: string
  requested_by?: PersonRef
}

export type Video = {
  id: string
  filename: string
  size_bytes: number
  uploaded_at: string
  uploaded_by: PersonRef
  latest_job: Job | null
}

export type Survey = {
  id: string
  name: string
  intersection: string
  location: string
  camera_position: string
  created_at: string
  created_by: PersonRef
  videos: Video[]
}

export type SurveyForm = {
  name: string
  intersection: string
  location: string
  camera_position: string
}

export type VisionStatus = {
  ready: boolean
  problem: string | null
  model_file: string | null
  model_size_bytes: number | null
  model_source: string
  dependencies: Record<string, boolean>
  tracker: string
  settings: {
    confidence: number
    target_fps: number
    min_track_frames: number
    /** A fixed pixel size, or "auto" to follow each video's resolution. */
    image_size: number | 'auto'
  }
  counted_classes: string[]
}

/** Thrown when the browser cannot reach the API at all (server stopped, Wi-Fi dropped). */
export class OfflineError extends Error {}

function detailMessage(payload: unknown, status: number): string {
  const detail = (payload as { detail?: unknown } | null)?.detail
  if (Array.isArray(detail)) return detail.map((item: { msg?: string }) => item.msg ?? 'Invalid value').join(', ')
  if (typeof detail === 'string') return detail
  if (status === 502 || status === 503 || status === 504) return 'The TRAFFIX API is not responding.'
  return `Request failed (${status})`
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new OfflineError('Cannot reach the TRAFFIX API. Check that the backend is running.')
  }
  if (response.status === 204) return undefined as T
  const payload: unknown = await response.json().catch(() => null)
  if (response.status === 401) notifyUnauthorized()
  if (!response.ok) {
    // The Vite proxy answers 5xx with an empty body when the backend is down.
    if (response.status >= 500 && payload === null) throw new OfflineError(detailMessage(payload, response.status))
    if (response.status === 503) throw new OfflineError(detailMessage(payload, response.status))
    throw new Error(detailMessage(payload, response.status))
  }
  return payload as T
}

/** fetch() cannot report upload progress, so large field videos go through XHR. */
export function uploadVideoFile(surveyId: string, file: File, onProgress: (fraction: number) => void): Promise<Video> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    const data = new FormData()
    data.append('file', file, file.name)
    request.open('POST', `/api/surveys/${surveyId}/videos`)
    request.responseType = 'json'
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    }
    request.onload = () => {
      if (request.status === 401) notifyUnauthorized()
      if (request.status >= 200 && request.status < 300) resolve(request.response as Video)
      else reject(new Error(detailMessage(request.response, request.status)))
    }
    request.onerror = () => reject(new OfflineError('Upload interrupted. Check the connection to the TRAFFIX API.'))
    request.send(data)
  })
}
