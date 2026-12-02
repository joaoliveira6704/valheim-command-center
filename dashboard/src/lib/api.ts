import type {
  AuditEntry,
  AuthState,
  Backup,
  LogEntry,
  MapHealth,
  MapState,
  Metrics,
  Player,
  PlayerDetails,
  PlayersResponse,
  ServerConfig,
  Settings,
  ServerVersion,
  Status,
  TotpStart,
  UpdateInfo,
  VersionApplyRequest,
} from '../types'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  })
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { error: text }
    }
  }
  if (!res.ok) {
    const payload = (data || {}) as { error?: string; message?: string; code?: string }
    throw new ApiError(payload.error || payload.message || `Request failed (${res.status})`, res.status, payload.code)
  }
  return data as T
}

export const api = {
  authState: () => request<AuthState>('/api/auth/state'),
  login: (username: string, password: string, totp?: string) =>
    request<AuthState>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, totp }),
    }),
  setup: (body: { username: string; password: string; agentToken: string; serverName?: string }) =>
    request<AuthState>('/api/auth/setup', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  status: () => request<Status>('/api/status'),
  metrics: () => request<Metrics>('/api/metrics'),
  logs: (lines = 200) => request<{ entries: LogEntry[] }>(`/api/logs?lines=${lines}`),

  action: (action: string, body: Record<string, unknown> = {}) =>
    request<{ ok: boolean; message?: string; output?: string }>(`/api/actions/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  config: () => request<{ config: ServerConfig; raw?: string }>('/api/config'),
  saveConfig: (config: Partial<ServerConfig> & { restart?: boolean }) =>
    request<{ ok: boolean; config: ServerConfig; message?: string }>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  backups: () => request<{ backups: Backup[] }>('/api/backups'),
  createBackup: (note?: string) =>
    request<{ ok: boolean; backup: Backup }>('/api/backups', {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  restoreBackup: (id: string) =>
    request<{ ok: boolean; message?: string }>(`/api/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),
  deleteBackup: (id: string) =>
    request<{ ok: boolean }>(`/api/backups/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  players: () => request<PlayersResponse>('/api/players'),
  playerDetails: (identity: string) =>
    request<PlayerDetails>(`/api/players/${encodeURIComponent(identity)}/details`),
  setPlayerAdmin: (identity: string, enabled: boolean) =>
    request<{ ok: boolean; admin: boolean; output?: string }>(
      `/api/players/${encodeURIComponent(identity)}/admin`,
      { method: 'POST', body: JSON.stringify({ enabled }) },
    ),
  kickPlayer: (name: string, reason?: string) =>
    request<{ ok: boolean; output?: string }>(`/api/players/${encodeURIComponent(name)}/kick`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  banPlayer: (name: string) =>
    request<{ ok: boolean; output?: string }>(`/api/players/${encodeURIComponent(name)}/ban`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  forgetPlayer: (identity: string) =>
    request<{ ok: boolean; player?: string; message?: string }>(
      `/api/players/${encodeURIComponent(identity)}`,
      { method: 'DELETE' },
    ),

  mapHealth: () => request<{ map: MapHealth }>('/api/map/health'),
  mapState: () => request<MapState>('/api/map/state'),
  mapImageUrl: (kind: 'image' | 'fog' = 'image', tick = 0) => `/api/map/${kind}?t=${tick}`,

  rconHealth: () => request<{ rcon: Status['rcon'] }>('/api/rcon/health'),
  rcon: (command: string) =>
    request<{ ok: boolean; output: string }>('/api/rcon', {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  updates: () => request<{ update: UpdateInfo }>('/api/updates'),
  checkUpdates: () => request<{ update: UpdateInfo }>('/api/updates/check', { method: 'POST' }),
  applyUpdate: () => request<{ ok: boolean; message?: string }>('/api/updates/apply', { method: 'POST' }),

  versions: (refresh = false) =>
    request<{ version: ServerVersion }>(`/api/versions${refresh ? '?refresh=1' : ''}`),
  applyVersion: (body: VersionApplyRequest) =>
    request<{ ok: boolean; message?: string; version: ServerVersion }>('/api/versions/apply', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  audit: (limit = 80) => request<{ entries: AuditEntry[] }>(`/api/audit?limit=${limit}`),
  settings: () => request<{ settings: Settings }>('/api/settings'),
  saveSettings: (settings: Partial<Settings> & { agentToken?: string }) =>
    request<{ settings: Settings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  testAgent: () => request<{ ok: boolean; message?: string; status?: string }>('/api/agent/test', { method: 'POST' }),

  startTotp: () => request<TotpStart>('/api/auth/totp/start', { method: 'POST' }),
  enableTotp: (code: string) =>
    request<{ ok: boolean }>('/api/auth/totp/enable', { method: 'POST', body: JSON.stringify({ code }) }),
  disableTotp: (password: string) =>
    request<{ ok: boolean }>('/api/auth/totp/disable', { method: 'POST', body: JSON.stringify({ password }) }),
}

export function streamLogs(onEntry: (entry: LogEntry) => void, onStatus?: (connected: boolean) => void): () => void {
  const source = new EventSource('/api/logs/stream')
  source.onopen = () => onStatus?.(true)
  source.onerror = () => onStatus?.(false)
  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data) as LogEntry
      onEntry(data)
    } catch {
      // ignore malformed frames
    }
  }
  return () => source.close()
}
