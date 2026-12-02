import { useMemo, useState } from 'react'
import {
  Activity,
  Archive,
  CheckCircle2,
  EyeOff,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Terminal,
  Users,
  XCircle,
} from 'lucide-react'
import type { AuditEntry } from '../types'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatDateTime, formatRelative } from '../lib/utils'
import { Card, EmptyState, SectionHeader } from './ui'

const actionMeta: Record<string, { icon: typeof Activity; tone: string }> = {
  'server.start': { icon: Activity, tone: 'text-emerald-300/75 bg-emerald-400/[0.06] border-emerald-400/15' },
  'server.stop': { icon: Activity, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' },
  'server.restart': { icon: RefreshCw, tone: 'text-rune/75 bg-rune/[0.06] border-rune/15' },
  'server.save': { icon: Archive, tone: 'text-frost/75 bg-frost/[0.05] border-frost/15' },
  'backup.create': { icon: Archive, tone: 'text-frost/75 bg-frost/[0.05] border-frost/15' },
  'backup.restore': { icon: Archive, tone: 'text-rune/75 bg-rune/[0.06] border-rune/15' },
  'backup.delete': { icon: Archive, tone: 'text-[#e9a193] bg-blood/[0.05] border-blood/15' },
  'update.apply': { icon: RefreshCw, tone: 'text-rune/75 bg-rune/[0.06] border-rune/15' },
  'version.apply': { icon: Package, tone: 'text-gold/80 bg-gold/[0.06] border-gold/15' },
  'update.check': { icon: ShieldCheck, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' },
  'config.update': { icon: Settings2, tone: 'text-frost/75 bg-frost/[0.05] border-frost/15' },
  'player.kick': { icon: Users, tone: 'text-rune/75 bg-rune/[0.06] border-rune/15' },
  'player.ban': { icon: Users, tone: 'text-[#e9a193] bg-blood/[0.05] border-blood/15' },
  'player.forget': { icon: EyeOff, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' },
  'rcon.command': { icon: Terminal, tone: 'text-frost/75 bg-frost/[0.05] border-frost/15' },
  setup: { icon: ShieldCheck, tone: 'text-emerald-300/75 bg-emerald-400/[0.06] border-emerald-400/15' },
  login: { icon: ShieldCheck, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' },
  logout: { icon: ShieldCheck, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' },
}

function labelFor(action: string) {
  return action
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' · ')
}

export function Audit() {
  const { data, error, loading, refresh, refreshing } = useAsync(() => api.audit(150), [], { interval: 30000 })
  const entries = data?.entries || []
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return entries
    return entries.filter((entry) =>
      [entry.action, entry.detail, entry.user, entry.ip].filter(Boolean).join(' ').toLowerCase().includes(needle),
    )
  }, [entries, search])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Accountability"
          title="Every action, accounted for"
          description="A local record of dashboard actions, server lifecycle, backups, updates and RCON commands. Stored in the dashboard data volume; the host agent keeps its own audit trail too."
        />
        <div className="flex gap-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mist/35" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search audit…" className="input h-9 w-44 py-1.5 pl-8 text-xs sm:w-56" />
          </div>
          <button type="button" onClick={refresh} disabled={refreshing} className="btn-ghost">
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div>
            <div className="text-sm font-medium text-[#eee7d6]">Activity timeline</div>
            <div className="text-[10px] text-mist/40">{filtered.length} of {entries.length} entries</div>
          </div>
          <span className="chip-muted"><ShieldCheck size={11} /> LAN administrator actions</span>
        </div>

        {loading && !entries.length ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-mist/40"><Loader2 size={14} className="animate-spin" /> Reading the runes…</div>
        ) : error && !entries.length ? (
          <EmptyState
            icon={<ShieldCheck size={20} />}
            title="Could not load the audit log"
            description={error instanceof Error ? error.message : String(error)}
            className="m-5 border-white/[0.06]"
          />
        ) : filtered.length ? (
          <div className="divide-y divide-white/[0.045]">
            {filtered.map((entry) => {
              const meta = actionMeta[entry.action] || { icon: Activity, tone: 'text-mist/60 bg-white/[0.03] border-white/[0.07]' }
              const Icon = meta.icon
              return (
                <div key={entry.id} className="flex items-start gap-4 px-5 py-4 transition hover:bg-white/[0.018]">
                  <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border', meta.tone)}>
                    <Icon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-medium text-[#ece5d4]">{labelFor(entry.action)}</span>
                      {entry.ok ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300/60"><CheckCircle2 size={10} /> ok</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] text-[#e9a193]"><XCircle size={10} /> failed</span>
                      )}
                    </div>
                    {entry.detail && <div className="mt-1 text-xs leading-relaxed text-mist/50">{entry.detail}</div>}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-mist/30">
                      <span>{entry.user || 'system'}</span>
                      <span>·</span>
                      <span>{formatDateTime(entry.ts)}</span>
                      {entry.ip && <><span>·</span><span className="font-mono">{entry.ip}</span></>}
                    </div>
                  </div>
                  <span className="hidden shrink-0 pt-1 text-[10px] text-mist/30 sm:block">{formatRelative(entry.ts)}</span>
                </div>
              )
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Activity size={20} />}
            title={search ? 'No matching actions' : 'No activity yet'}
            description={search ? 'Try a different search term.' : 'Start, save, back up, or change a setting and the action will appear here.'}
            className="m-5 border-white/[0.06]"
          />
        )}
      </Card>
    </div>
  )
}
