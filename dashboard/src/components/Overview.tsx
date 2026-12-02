import { motion } from 'framer-motion'
import {
  Activity,
  Archive,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  Database,
  Globe2,
  HardDrive,
  MemoryStick,
  Play,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
  Wifi,
  Zap,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { AuditEntry, Metrics, NavKey, Status } from '../types'
import { cn, formatBytes, formatDuration, formatRelative, formatTime } from '../lib/utils'
import { useNow } from '../lib/hooks'
import { Avatar, Card, ProgressBar, SectionHeader, Skeleton, StatusDot, StatusPill } from './ui'

function StatusOrb({ state }: { state: Status['service']['state'] }) {
  const running = state === 'running'
  const color = running ? '#34d399' : state === 'failed' ? '#c9614d' : '#d9b56b'
  return (
    <div className="relative flex h-32 w-32 shrink-0 items-center justify-center">
      <div
        className="absolute inset-0 rounded-full opacity-30 blur-2xl"
        style={{ background: `radial-gradient(circle, ${color}55, transparent 68%)` }}
      />
      <svg className="absolute inset-0 h-full w-full animate-pulse-ring" viewBox="0 0 128 128" aria-hidden="true">
        <circle cx="64" cy="64" r="58" fill="none" stroke={color} strokeOpacity="0.16" strokeWidth="1" />
        <circle cx="64" cy="64" r="48" fill="none" stroke={color} strokeOpacity="0.25" strokeWidth="1" strokeDasharray="3 8" />
        <circle cx="64" cy="64" r="38" fill="none" stroke={color} strokeOpacity="0.14" strokeWidth="1" />
      </svg>
      <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-white/[0.1] bg-[#0b1210]/90 shadow-glass">
        <div
          className="absolute inset-1 rounded-full opacity-25"
          style={{ background: `radial-gradient(circle at 35% 25%, ${color}, transparent 65%)` }}
        />
        {running ? (
          <Activity size={30} className="relative text-emerald-300" strokeWidth={1.4} />
        ) : (
          <Power size={30} className="relative text-rune/80" strokeWidth={1.4} />
        )}
      </div>
      <span className="absolute bottom-1 right-2 flex h-5 w-5 items-center justify-center rounded-full border border-white/10 bg-[#0a100e]">
        <StatusDot state={state} />
      </span>
    </div>
  )
}

function SaveRing({ status }: { status?: Status }) {
  const now = useNow(1000)
  const interval = (status?.config.saveInterval || 1800) * 1000
  const next = status?.nextSaveAt ? new Date(status.nextSaveAt).getTime() : 0
  const remaining = next ? Math.max(0, next - now) : 0
  const progress = next ? Math.max(0, Math.min(1, 1 - remaining / interval)) : 0
  const radius = 48
  const circumference = 2 * Math.PI * radius
  const mm = Math.floor(remaining / 60000)
  const ss = Math.floor((remaining % 60000) / 1000)
  return (
    <Card className="relative overflow-hidden">
      <div className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-rune/[0.055] blur-2xl" />
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="label">Autosave</div>
          <div className="mt-1 text-sm text-mist/60">Next world save</div>
        </div>
        <span className="chip-rune">
          <Save size={11} />
          {Math.round((status?.config.saveInterval || 1800) / 60)}m
        </span>
      </div>
      <div className="mt-5 flex items-center gap-5">
        <div className="relative h-[118px] w-[118px] shrink-0">
          <svg className="h-full w-full -rotate-90" viewBox="0 0 112 112">
            <circle cx="56" cy="56" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="5" />
            <circle
              cx="56"
              cy="56"
              r={radius}
              fill="none"
              stroke="url(#save-gradient)"
              strokeWidth="5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
              className="transition-all duration-1000"
            />
            <defs>
              <linearGradient id="save-gradient" x1="0" y1="0" x2="1" y2="1">
                <stop stopColor="#93bdb4" />
                <stop offset="1" stopColor="#d9b56b" />
              </linearGradient>
            </defs>
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <div className="font-display text-2xl font-semibold tracking-tight text-[#f0e8d6]">
              {next ? `${mm}:${String(ss).padStart(2, '0')}` : '—'}
            </div>
            <div className="mt-0.5 text-[9px] uppercase tracking-[0.18em] text-mist/40">remaining</div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs leading-relaxed text-mist/55">
            {status?.service.state === 'running'
              ? 'The world is saved on a steady rhythm. Native rotation keeps the last four snapshots.'
              : 'Autosave resumes when the realm wakes.'}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[11px] text-mist/45">
            <CheckCircle2 size={12} className="text-emerald-300/70" />
            Last save {formatRelative(status?.lastSave)}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-mist/45">
            <ShieldCheck size={12} className="text-frost/70" />
            {status?.world.nativeBackups ?? 0} native backups
          </div>
        </div>
      </div>
    </Card>
  )
}

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: { name?: string; value?: number; color?: string }[]; label?: string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-white/[0.09] bg-[#0b1210]/95 px-3 py-2 text-xs shadow-glass backdrop-blur-xl">
      <div className="mb-1 text-[10px] uppercase tracking-wider text-mist/40">{label}</div>
      {payload.map((item) => (
        <div key={item.name} className="flex items-center gap-2 text-mist/70">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: item.color }} />
          <span className="capitalize">{item.name}</span>
          <span className="ml-auto font-medium text-[#eee6d3]">{Math.round(item.value || 0)}%</span>
        </div>
      ))}
    </div>
  )
}

function PerformanceCard({ metrics }: { metrics?: Metrics }) {
  const history = metrics?.history || []
  const data = history.slice(-36).map((point) => ({
    time: formatTime(point.ts).slice(0, 5),
    cpu: point.cpuPercent,
    ram: point.memoryTotalBytes ? (point.memoryUsedBytes / point.memoryTotalBytes) * 100 : 0,
  }))
  const current = metrics?.current
  const cpu = current?.cpuPercent ?? 0
  const ram = current?.memoryTotalBytes ? (current.memoryUsedBytes / current.memoryTotalBytes) * 100 : 0
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="label">Performance</div>
          <div className="mt-1 text-sm text-mist/60">Host load, last 36 minutes</div>
        </div>
        <span className="chip-green">
          <Activity size={11} />
          Live
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/[0.055] bg-black/15 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-mist/40">
            <Cpu size={11} /> CPU
          </div>
          <div className="mt-1 font-display text-xl text-[#f0e8d6]">{Math.round(cpu)}%</div>
          <ProgressBar value={cpu} className="mt-2" tone={cpu > 80 ? 'blood' : 'rune'} />
        </div>
        <div className="rounded-xl border border-white/[0.055] bg-black/15 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-mist/40">
            <MemoryStick size={11} /> Memory
          </div>
          <div className="mt-1 font-display text-xl text-[#f0e8d6]">{Math.round(ram)}%</div>
          <ProgressBar value={ram} className="mt-2" tone={ram > 85 ? 'blood' : 'emerald'} />
        </div>
      </div>
      <div className="mt-4 h-[132px] w-full">
        {data.length > 1 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 2, left: -28, bottom: 0 }}>
              <defs>
                <linearGradient id="cpu-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#d9b56b" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="#d9b56b" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="ram-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#93bdb4" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="#93bdb4" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="time" tick={{ fill: 'rgba(154,169,162,0.35)', fontSize: 9 }} tickLine={false} axisLine={false} interval={8} />
              <YAxis domain={[0, 100]} tick={{ fill: 'rgba(154,169,162,0.3)', fontSize: 9 }} tickLine={false} axisLine={false} tickFormatter={(value) => `${value}%`} />
              <Tooltip content={<ChartTooltip />} />
              <Area type="monotone" dataKey="cpu" name="CPU" stroke="#d9b56b" strokeWidth={1.5} fill="url(#cpu-fill)" dot={false} />
              <Area type="monotone" dataKey="ram" name="RAM" stroke="#93bdb4" strokeWidth={1.2} fill="url(#ram-fill)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-white/[0.07] text-[11px] text-mist/35">
            Collecting host samples…
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between text-[10px] text-mist/35">
        <span>Load {metrics?.host.load1?.toFixed(2) ?? '—'} / {metrics?.host.load5?.toFixed(2) ?? '—'} / {metrics?.host.load15?.toFixed(2) ?? '—'}</span>
        <span className="flex items-center gap-1"><HardDrive size={10} /> {formatBytes(metrics?.current.diskUsedBytes)} / {formatBytes(metrics?.current.diskTotalBytes)}</span>
      </div>
    </Card>
  )
}

function PlayersCard({ status, onNavigate }: { status?: Status; onNavigate: () => void }) {
  const online = status?.players.filter((player) => player.online) ?? []
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="label">Mead hall</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-2xl text-[#f0e8d6]">{online.length}</span>
            <span className="text-xs text-mist/45">of {status?.players.length ?? 0} known</span>
          </div>
        </div>
        <span className={cn('chip', online.length ? 'chip-green' : 'chip-muted')}>
          <Users size={11} />
          {online.length ? 'Vikings online' : 'Quiet'}
        </span>
      </div>
      <div className="mt-4 flex-1 space-y-1.5">
        {online.length ? (
          online.slice(0, 5).map((player) => (
            <div key={player.name} className="flex items-center gap-3 rounded-xl border border-transparent px-1 py-2 transition hover:border-white/[0.06] hover:bg-white/[0.02]">
              <Avatar name={player.name} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-[#ece5d4]">{player.name}</div>
                <div className="text-[10px] text-mist/40">{player.platform || 'Unknown platform'}</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-mist/55">{formatDuration(player.sessionSeconds)}</div>
                <div className="text-[9px] text-emerald-300/50">in realm</div>
              </div>
            </div>
          ))
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.07] px-4 py-8 text-center">
            <Users size={20} className="mb-2 text-mist/25" />
            <div className="text-xs text-mist/45">The mead hall is quiet.</div>
            <div className="mt-1 text-[10px] text-mist/30">Players appear here when RCON is connected.</div>
          </div>
        )}
      </div>
      <button type="button" onClick={onNavigate} className="mt-4 flex items-center gap-1.5 text-xs text-rune/70 transition hover:text-gold">
        Manage players <ArrowRight size={12} />
      </button>
    </Card>
  )
}

function WorldCard({ status, onNavigate }: { status?: Status; onNavigate: () => void }) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="label">World</div>
          <div className="mt-1 font-display text-xl text-[#f0e8d6]">{status?.world.name || status?.config.worldName || '—'}</div>
        </div>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-frost/15 bg-frost/[0.05] text-frost/70">
          <Database size={16} />
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-mist/35">Save size</div>
          <div className="mt-1 text-mist/75">{formatBytes(status?.world.sizeBytes)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-mist/35">Last modified</div>
          <div className="mt-1 text-mist/75">{formatRelative(status?.world.lastModified)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-mist/35">Native backups</div>
          <div className="mt-1 text-mist/75">{status?.world.nativeBackups ?? 0}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-mist/35">Crossplay</div>
          <div className="mt-1 flex items-center gap-1.5 text-mist/75">
            {status?.config.crossplay ? <><Wifi size={11} className="text-emerald-300/70" /> Enabled</> : 'Disabled'}
          </div>
        </div>
      </div>
      <button type="button" onClick={onNavigate} className="mt-4 flex items-center gap-1.5 text-xs text-rune/70 transition hover:text-gold">
        World settings <ArrowRight size={12} />
      </button>
    </Card>
  )
}

function UpdatesCard({
  status,
  onAction,
  busy,
  onNavigate,
}: {
  status?: Status
  onAction: (action: string) => void
  busy?: string
  onNavigate: () => void
}) {
  const update = status?.update
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="label">Server update</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="font-display text-xl text-[#f0e8d6]">Build {update?.currentBuild || '—'}</span>
            {update?.updateAvailable ? <span className="chip-rune">Update</span> : <span className="chip-green">Current</span>}
          </div>
        </div>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-rune/15 bg-rune/[0.05] text-rune/70">
          <RefreshCw size={16} />
        </span>
      </div>
      <div className="mt-4 space-y-2 text-[11px] text-mist/50">
        <div className="flex justify-between gap-3">
          <span>Latest build</span>
          <span className="text-mist/75">{update?.latestBuild || 'Not checked'}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span>Last checked</span>
          <span className="text-mist/75">{formatRelative(update?.lastChecked)}</span>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => onAction('check-update')} disabled={busy === 'check-update'} className="btn-ghost px-3 py-2 text-xs">
          <RefreshCw size={13} className={busy === 'check-update' ? 'animate-spin' : ''} /> Check now
        </button>
        {update?.updateAvailable && (
          <button type="button" onClick={() => onAction('update')} disabled={busy === 'update'} className="btn-primary px-3 py-2 text-xs">
            <Zap size={13} /> Update
          </button>
        )}
        <button type="button" onClick={onNavigate} className="ml-auto flex items-center gap-1 text-[11px] text-rune/65 hover:text-gold">
          Details <ArrowRight size={11} />
        </button>
      </div>
    </Card>
  )
}

function BackupsCard({
  status,
  onBackup,
  busy,
  onNavigate,
}: {
  status?: Status
  onBackup: () => void
  busy?: string
  onNavigate: () => void
}) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="label">Latest backup</div>
          <div className="mt-1 font-display text-lg text-[#f0e8d6]">{status?.lastBackup ? formatRelative(status.lastBackup.createdAt) : 'No backups yet'}</div>
        </div>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-frost/15 bg-frost/[0.05] text-frost/70">
          <Archive size={16} />
        </span>
      </div>
      {status?.lastBackup && (
        <div className="mt-3 truncate rounded-lg border border-white/[0.05] bg-black/15 px-2.5 py-2 font-mono text-[10px] text-mist/45">
          {status.lastBackup.name}
        </div>
      )}
      <div className="mt-4 flex items-center gap-2">
        <button type="button" onClick={onBackup} disabled={busy === 'backup'} className="btn-ghost px-3 py-2 text-xs">
          <Archive size={13} className={busy === 'backup' ? 'animate-pulse' : ''} /> Backup now
        </button>
        <button type="button" onClick={onNavigate} className="ml-auto flex items-center gap-1 text-[11px] text-rune/65 hover:text-gold">
          Manage <ArrowRight size={11} />
        </button>
      </div>
    </Card>
  )
}

const activityIcons: Record<string, typeof Activity> = {
  'server.start': Play,
  'server.stop': Power,
  'server.restart': RefreshCw,
  'server.save': Save,
  'backup.create': Archive,
  'backup.restore': Archive,
  'update.apply': Zap,
  'config.update': Database,
  'player.kick': Users,
  'player.ban': Users,
  'update.check': Cloud,
}

function ActivityCard({ entries, onNavigate }: { entries: AuditEntry[]; onNavigate: () => void }) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="label">Recent activity</div>
          <div className="mt-1 text-sm text-mist/60">Actions in this realm</div>
        </div>
        <button type="button" onClick={onNavigate} className="text-[11px] text-rune/65 hover:text-gold">View all</button>
      </div>
      <div className="mt-4 space-y-3">
        {entries.slice(0, 4).map((entry) => {
          const Icon = activityIcons[entry.action] || Activity
          return (
            <div key={entry.id} className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.025] text-mist/55">
                <Icon size={12} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs text-mist/75">{entry.detail || entry.action}</div>
                <div className="mt-0.5 text-[10px] text-mist/35">{entry.user} · {formatRelative(entry.ts)}</div>
              </div>
              <span className={cn('mt-1 h-1.5 w-1.5 shrink-0 rounded-full', entry.ok ? 'bg-emerald-400/70' : 'bg-blood/80')} />
            </div>
          )
        })}
        {!entries.length && <div className="py-6 text-center text-xs text-mist/35">No actions recorded yet.</div>}
      </div>
    </Card>
  )
}

export function Overview({
  status,
  metrics,
  audit,
  loading,
  error,
  onNavigate,
  onAction,
  onBackup,
  busy,
}: {
  status?: Status
  metrics?: Metrics
  audit: AuditEntry[]
  loading: boolean
  error?: string
  onNavigate: (key: NavKey) => void
  onAction: (action: string) => void
  onBackup: () => void
  busy?: string
}) {
  if (loading && !status) {
    return (
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8"><Skeleton className="h-[280px] w-full" /></div>
        <div className="xl:col-span-4"><Skeleton className="h-[280px] w-full" /></div>
        <div className="xl:col-span-8 grid gap-5 md:grid-cols-2"><Skeleton className="h-[300px]" /><Skeleton className="h-[300px]" /></div>
        <div className="xl:col-span-4"><Skeleton className="h-[300px]" /></div>
      </div>
    )
  }

  const state = status?.service.state || 'unknown'
  const running = state === 'running'
  const online = status?.players.filter((player) => player.online) ?? []
  const crossplay = status?.config.crossplay

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="space-y-5">
      {error && (
        <div className="glass flex flex-wrap items-center gap-3 border-rune/15 bg-rune/[0.035] px-4 py-3 text-xs text-rune/75">
          <ShieldCheck size={15} />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => onNavigate('settings')} className="btn-ghost px-2.5 py-1.5 text-[11px]">Agent settings</button>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-12">
        <section className="glass relative flex flex-col overflow-hidden p-5 sm:p-7 xl:col-span-8">
          <div className="pointer-events-none absolute inset-0 bg-rune-grid bg-rune-grid opacity-40 [mask-image:linear-gradient(to_right,black,transparent_75%)]" />
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-rune/[0.06] blur-3xl" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
            <StatusOrb state={state} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill state={state} />
                {crossplay && <span className="chip-muted"><Cloud size={10} /> Crossplay</span>}
                <span className="chip-muted"><Wifi size={10} /> LAN only</span>
              </div>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#f3ebd8] sm:text-4xl">
                {running ? 'The realm is awake.' : state === 'stopped' ? 'The realm sleeps.' : 'The gate is stirring.'}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist/55">
                {running
                  ? `${status?.config.serverName || 'Your server'} is serving ${online.length} ${online.length === 1 ? 'Viking' : 'Vikings'} on ${status?.world.name || status?.config.worldName || 'the world'}. Every save is watched, every backup is kept.`
                  : state === 'stopped'
                    ? 'Start the server when your crew is ready. The world, settings and backups are waiting exactly where you left them.'
                    : 'The server is changing state. Give it a moment — the dashboard will follow along.'}
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] text-mist/45">
                <span className="flex items-center gap-1.5"><Activity size={12} className="text-emerald-300/60" /> Uptime {formatDuration(status?.service.uptimeSeconds)}</span>
                <span className="flex items-center gap-1.5"><Users size={12} className="text-frost/60" /> {online.length} online</span>
                <span className="flex items-center gap-1.5"><Cloud size={12} className="text-rune/60" /> Port {status?.config.serverPort || 2456}</span>
                <span className="flex items-center gap-1.5"><ShieldCheck size={12} className="text-rune/60" /> {status?.rcon.connected ? 'RCON connected' : 'RCON offline'}</span>
              </div>
            </div>
          </div>
          <div className="relative mt-7 flex flex-wrap gap-2 border-t border-white/[0.06] pt-5">
            {running ? (
              <>
                <button type="button" onClick={() => onAction('save')} disabled={busy === 'save'} className="btn-primary">
                  <Save size={15} className={busy === 'save' ? 'animate-pulse' : ''} /> Save now
                </button>
                <button type="button" onClick={() => onAction('restart')} disabled={busy === 'restart'} className="btn-ghost">
                  <RefreshCw size={15} className={busy === 'restart' ? 'animate-spin' : ''} /> Restart
                </button>
                <button type="button" onClick={() => onAction('stop')} disabled={busy === 'stop'} className="btn-ghost">
                  <Power size={15} /> Stop
                </button>
              </>
            ) : (
              <button type="button" onClick={() => onAction('start')} disabled={busy === 'start'} className="btn-primary">
                <Play size={15} /> Start server
              </button>
            )}
            <button type="button" onClick={onBackup} disabled={busy === 'backup'} className="btn-ghost">
              <Archive size={15} className={busy === 'backup' ? 'animate-pulse' : ''} /> Backup
            </button>
            <button type="button" onClick={() => onNavigate('console')} className="btn-ghost ml-auto">
              Open console <ArrowRight size={14} />
            </button>
          </div>

          <div className="relative mt-auto grid grid-cols-2 gap-x-5 gap-y-4 border-t border-white/[0.06] pt-5 sm:grid-cols-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-mist/35">
                <Globe2 size={11} className="text-frost/50" /> World
              </div>
              <div className="mt-1.5 truncate font-display text-sm text-[#e9e0cc]">{status?.world.name || status?.config.worldName || '—'}</div>
              <div className="mt-0.5 text-[10px] text-mist/35">{formatBytes(status?.world.sizeBytes)}</div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-mist/35">
                <Clock size={11} className="text-emerald-300/50" /> Last save
              </div>
              <div className="mt-1.5 truncate font-display text-sm text-[#e9e0cc]">{status?.lastSave ? formatRelative(status.lastSave) : '—'}</div>
              <div className="mt-0.5 text-[10px] text-mist/35">{status?.lastSave ? formatTime(status.lastSave) : 'No save recorded'}</div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-mist/35">
                <Save size={11} className="text-rune/60" /> Next save
              </div>
              <div className="mt-1.5 truncate font-display text-sm text-[#e9e0cc]">{status?.nextSaveAt ? formatRelative(status.nextSaveAt) : '—'}</div>
              <div className="mt-0.5 text-[10px] text-mist/35">Every {formatDuration(status?.config.saveInterval)}</div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-mist/35">
                <Cloud size={11} className="text-rune/60" /> Access
              </div>
              <div className="mt-1.5 truncate font-display text-sm text-[#e9e0cc]">{status?.config.crossplay ? 'Crossplay' : 'Steam only'}</div>
              <div className="mt-0.5 text-[10px] text-mist/35">Port {status?.config.serverPort || 2456} · LAN</div>
            </div>
          </div>
        </section>

        <div className="grid gap-5 xl:col-span-4">
          <SaveRing status={status} />
          <UpdatesCard status={status} onAction={onAction} busy={busy} onNavigate={() => onNavigate('updates')} />
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="grid gap-5 md:grid-cols-2 xl:col-span-8">
          <PlayersCard status={status} onNavigate={() => onNavigate('players')} />
          <PerformanceCard metrics={metrics} />
        </div>
        <div className="grid gap-5 xl:col-span-4">
          <WorldCard status={status} onNavigate={() => onNavigate('world')} />
          <BackupsCard status={status} onBackup={onBackup} busy={busy} onNavigate={() => onNavigate('backups')} />
          <ActivityCard entries={audit} onNavigate={() => onNavigate('audit')} />
        </div>
      </div>
    </motion.div>
  )
}
