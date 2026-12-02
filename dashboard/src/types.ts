export type ServerState = 'running' | 'stopped' | 'starting' | 'stopping' | 'failed' | 'unknown'

export interface ServiceStatus {
  state: ServerState
  activeState?: string
  subState?: string
  mainPid?: number
  memoryBytes?: number
  cpuSeconds?: number
  restarts?: number
  activeSince?: string
  uptimeSeconds?: number
}

export interface ServerConfig {
  serverName: string
  serverPort: number
  worldName: string
  serverPass?: string
  serverPassSet?: boolean
  serverPublic: boolean
  crossplay: boolean
  saveInterval: number
  backups: number
  backupsShort?: number
  backupsLong?: number
  saveDir: string
  extraArgs?: string
  worldPreset?: string
  worldModifiers?: string
  worldKeys?: string
  rconEnabled: boolean
  rconPort?: number
}

export interface PlayerCoordinates {
  x: number
  y: number
  z: number
}

export interface PlayerZone {
  x: number
  z: number
}

export interface Player {
  name: string
  lastSeen?: string
  online: boolean
  platform?: string
  sessionSeconds?: number
  steamId?: string
  playerId?: string
  position?: string
  coordinates?: PlayerCoordinates
  zone?: PlayerZone
  hp?: number
  maxHp?: number
  publicPosition?: boolean
  platformName?: string
  admin?: boolean
  joinedAt?: string
  raw?: string
}

export interface PlayerDetails {
  player: Player
  admin: boolean
  raw?: string
  source?: string
}

export interface PlayersResponse {
  players: Player[]
  admins?: string[]
  source?: string
}

export interface MapHealth {
  enabled: boolean
  connected: boolean
  port?: number
  error?: string
}

export interface MapState {
  world?: string
  day?: number
  players?: Array<{ name?: string; x?: number; z?: number }>
  rev?: Record<string, number>
  [key: string]: unknown
}

export interface WorldInfo {
  name: string
  saveDir: string
  sizeBytes?: number
  lastModified?: string
  day?: number
  seed?: string
  nativeBackups?: number
}

export interface RconHealth {
  enabled: boolean
  connected: boolean
  port?: number
  error?: string
  lastCommandAt?: string
}

export interface UpdateInfo {
  currentBuild?: string
  latestBuild?: string
  updateAvailable: boolean
  lastChecked?: string
  branch?: string
  error?: string
  checking?: boolean
  channel?: 'latest' | 'branch' | 'manifest'
  pinned?: boolean
  version?: string
  installedManifest?: string
  latestManifest?: string
}

export type VersionChannel = 'latest' | 'branch' | 'manifest'

export interface VersionOption {
  id: string
  channel: VersionChannel
  label: string
  version?: string
  build?: string
  manifest?: string
  branch?: string
  note?: string
  passwordRequired?: boolean
  current?: boolean
}

export interface InstalledVersion {
  version?: string
  build?: string
  manifest?: string
  channel?: VersionChannel
  branch?: string
}

export interface ServerVersion {
  pinned: boolean
  channel: VersionChannel
  branch?: string
  manifest?: string
  version?: string
  build?: string
  label: string
  installed: InstalledVersion
  latest: {
    version?: string
    build?: string
    manifest?: string
  }
  options: VersionOption[]
  lastChecked?: string
  error?: string
}

export interface VersionApplyRequest {
  channel: VersionChannel
  branch?: string
  manifest?: string
  version?: string
  password?: string
}

export interface HostInfo {
  cpuPercent?: number
  memoryUsedBytes?: number
  memoryTotalBytes?: number
  diskUsedBytes?: number
  diskTotalBytes?: number
  load1?: number
  load5?: number
  load15?: number
  netRxBytes?: number
  netTxBytes?: number
  uptimeSeconds?: number
  cpuCount?: number
}

export interface Status {
  service: ServiceStatus
  config: ServerConfig
  world: WorldInfo
  players: Player[]
  rcon: RconHealth
  update: UpdateInfo
  host: HostInfo
  lastSave?: string
  nextSaveAt?: string
  lastBackup?: Backup
  agent?: {
    version?: string
    hostname?: string
    platform?: string
    startedAt?: string
  }
  fetchedAt?: string
}

export interface MetricsPoint {
  ts: string
  cpuPercent: number
  memoryUsedBytes: number
  memoryTotalBytes: number
  processRssBytes?: number
  processCpuPercent?: number
  diskUsedBytes: number
  diskTotalBytes: number
  players?: number
  netRxBytes?: number
  netTxBytes?: number
}

export interface Metrics {
  current: MetricsPoint
  history: MetricsPoint[]
  host: HostInfo
}

export interface Backup {
  id: string
  name: string
  path?: string
  sizeBytes: number
  createdAt: string
  type: 'manual' | 'auto' | 'pre-update' | 'pre-restore' | 'unknown'
  world?: string
  downloadable?: boolean
  note?: string
}

export interface LogEntry {
  ts: string
  message: string
  level?: 'info' | 'warn' | 'error' | 'debug'
  source?: string
}

export interface AuditEntry {
  id: string
  ts: string
  user?: string
  action: string
  detail?: string
  ok: boolean
  ip?: string
}

export interface Settings {
  serverName: string
  timezone: string
  autoRefreshSeconds: number
  updateCheckHours: number
  backupReminderHours: number
  scheduledRestart?: string
  scheduledBackupHours?: number
  agentTokenSet: boolean
  agentSocket?: string
  mock?: boolean
}

export interface AuthUser {
  id: string
  username: string
  totpEnabled: boolean
  createdAt?: string
}

export interface AuthState {
  setupRequired: boolean
  authenticated: boolean
  user?: AuthUser
  mock?: boolean
}

export interface TotpStart {
  secret: string
  uri: string
}

export type NavKey =
  | 'overview'
  | 'console'
  | 'players'
  | 'map'
  | 'world'
  | 'backups'
  | 'updates'
  | 'audit'
  | 'settings'

export interface Toast {
  id: string
  title: string
  message?: string
  tone: 'success' | 'error' | 'info'
}
