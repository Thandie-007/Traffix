export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Harare',
})

export function formatDate(value: string): string {
  return dateFormat.format(new Date(value))
}

export function formatRelative(value: string): string {
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return formatDate(value)
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  const clock = `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
  return hours ? `${hours}:${clock}` : clock
}

const classColors: Record<string, string> = {
  car: '#14866b',
  truck: '#c7802b',
  bus: '#7a5cc9',
  minibus: '#9b6fd6',
  kombi: '#9b6fd6',
  motorcycle: '#2f7fc1',
  bicycle: '#3a9e4d',
  person: '#cf5a6b',
}

export function classColor(label: string): string {
  return classColors[label.toLowerCase()] ?? '#6f8178'
}

export function classLabel(label: string): string {
  const plural: Record<string, string> = { person: 'Pedestrians', bus: 'Buses' }
  const lower = label.toLowerCase()
  if (plural[lower]) return plural[lower]
  return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}s`
}
