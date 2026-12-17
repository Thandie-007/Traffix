import type { Role } from './api'

export const ROLE_OPTIONS: { value: Role; label: string; description: string }[] = [
  { value: 'field_monitor', label: 'Field monitor', description: 'Records and uploads intersection footage, and submits corrections.' },
  { value: 'engineer', label: 'Engineer', description: 'Runs analysis, reviews results and approves corrections.' },
  { value: 'reviewer', label: 'Reviewer', description: 'Checks submitted corrections and approves or rejects them.' },
  { value: 'admin', label: 'Administrator', description: 'Manages people, roles and password resets for this TRAFFIX install.' },
]

export function roleLabel(role: Role): string {
  return ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role
}

// These mirror the server rules so people see problems before they submit.
// The server still checks everything.
const NAME_PATTERN = /^[\p{L}]+(?:[ '-][\p{L}]+)*$/u

export function tidyName(value: string): string {
  return value.normalize('NFC').replace(/’/g, "'").split(/\s+/).filter(Boolean).join(' ')
}

export function nameError(value: string, label: string): string {
  const name = tidyName(value)
  if (!name) return `${label} is required.`
  if (name.length > 60) return `${label} must be 60 characters or fewer.`
  if (!NAME_PATTERN.test(name)) return `${label} can only contain letters, spaces, hyphens (-) and apostrophes (').`
  return ''
}

export function emailError(value: string): string {
  const email = value.trim()
  if (!email) return 'Email address is required.'
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return 'Enter a valid email address, like name@example.com.'
  return ''
}

export function phoneError(value: string): string {
  const phone = value.trim()
  if (!phone) return ''
  const digits = phone.replace(/\D/g, '').length
  if (!/^\+?[0-9 ()-]+$/.test(phone) || digits < 7 || digits > 15) return 'Enter a valid phone number with 7 to 15 digits, like +263 77 123 4567.'
  return ''
}

export function passwordChecks(password: string, confirm: string) {
  return [
    { label: 'At least 8 characters', ok: password.length >= 8 },
    { label: 'At least one letter', ok: /\p{L}/u.test(password) },
    { label: 'At least one number', ok: /\d/.test(password) },
    { label: 'Both passwords match', ok: password.length > 0 && password === confirm },
  ]
}

export function initialsOf(firstNames: string, surname: string): string {
  return `${tidyName(firstNames).charAt(0)}${tidyName(surname).charAt(0)}`.toUpperCase()
}

const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Harare' })

export function formatWhen(value: string | null): string {
  return value ? dateTime.format(new Date(value)) : 'Never'
}
