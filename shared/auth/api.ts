export type Role = 'field_monitor' | 'engineer' | 'reviewer' | 'admin'

/** What anyone signed in may see about a person. Names are always two parts. */
export type Person = {
  id: string
  first_names: string
  surname: string
  display_name: string
  initials: string
  role: Role
  role_label: string
  active: boolean
}

/** A person's full profile: shown to themself and to administrators. */
export type Account = Person & {
  email: string
  phone: string
  created_at: string
  updated_at: string
  last_sign_in_at: string | null
}

export type ProfileFields = { first_names: string; surname: string; email: string; phone: string }
export type NewAccount = ProfileFields & { role: Role; password: string }

/** Apps fire this when any API call answers 401, so the sign-in screen comes back. */
export const UNAUTHORIZED_EVENT = 'traffix:unauthorized'

export function notifyUnauthorized(): void {
  window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
}

export function storageNotice(): string {
  const local = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)
  return local
    ? 'Accounts and data stay on this device. Nothing is sent to a cloud service.'
    : 'This hosted app sends data to its server. File uploads currently use temporary storage; do not upload sensitive footage.'
}

export class ApiError extends Error {
  status: number
  field?: string

  constructor(message: string, status: number, field?: string) {
    super(message)
    this.status = status
    this.field = field
  }
}

type ErrorItem = { msg?: string; loc?: (string | number)[] }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { credentials: 'same-origin', ...init })
  } catch {
    throw new ApiError('Cannot reach the TRAFFIX API. Check that the backend is running.', 0)
  }
  if (response.status === 204) return undefined as T
  const payload = (await response.json().catch(() => null)) as { detail?: unknown } | null
  if (!response.ok) {
    const detail = payload?.detail
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] as ErrorItem
      const field = first.loc?.[first.loc.length - 1]
      throw new ApiError(first.msg ?? 'Check the highlighted field.', response.status, typeof field === 'string' ? field : undefined)
    }
    if (typeof detail === 'string') throw new ApiError(detail, response.status)
    if (response.status >= 500) throw new ApiError('The TRAFFIX API is not responding.', 0)
    throw new ApiError(`Request failed (${response.status})`, response.status)
  }
  return payload as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const authApi = {
  status: () => request<{ has_users: boolean; user: Account | null }>('/api/auth/status'),
  profiles: () => request<Person[]>('/api/auth/profiles'),
  login: (body: { user_id?: string; email?: string; password: string }) => request<{ user: Account }>('/api/auth/login', json('POST', body)),
  register: (body: NewAccount) => request<{ user: Account }>('/api/auth/register', json('POST', body)),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  updateMe: (changes: Partial<ProfileFields>) => request<Account>('/api/auth/me', json('PATCH', changes)),
  changePassword: (body: { current_password: string; new_password: string }) => request<void>('/api/auth/password', json('POST', body)),
  reset: (body: { email: string; code: string; new_password: string }) => request<void>('/api/auth/reset', json('POST', body)),
  listUsers: (includeInactive: boolean) => request<Account[]>(`/api/users${includeInactive ? '?include_inactive=true' : ''}`),
  createUser: (body: NewAccount) => request<Account>('/api/users', json('POST', body)),
  updateUser: (id: string, changes: Partial<ProfileFields> & { role?: Role; active?: boolean }) => request<Account>(`/api/users/${id}`, json('PATCH', changes)),
  issueResetCode: (id: string) => request<{ code: string; expires_at: string }>(`/api/users/${id}/reset-code`, { method: 'POST' }),
}
