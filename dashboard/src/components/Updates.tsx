import { useState } from 'react'
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  DownloadCloud,
  ExternalLink,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import type { Status } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { formatDateTime, formatRelative } from '../lib/utils'
import { Card, ConfirmDialog, SectionHeader, Skeleton } from './ui'

export function Updates({
  status,
  notify,
  onRefresh,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onRefresh: () => void
}) {
  const { data, error, loading, refresh, refreshing } = useAsync(() => api.updates(), [], { interval: 60000 })
  const update = data?.update || status?.update
  const [checking, setChecking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [applying, setApplying] = useState(false)

  const check = async () => {
    setChecking(true)
    try {
      const result = await api.checkUpdates()
      notify(
        result.update.updateAvailable ? 'Update available' : 'Server is current',
        result.update.updateAvailable
          ? `Build ${result.update.latestBuild} is available. You are on ${result.update.currentBuild}.`
          : `Build ${result.update.currentBuild || 'unknown'} is the latest public build.`,
        result.update.updateAvailable ? 'info' : 'success',
      )
      refresh()
      onRefresh()
    } catch (err) {
      notify('Update check failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setChecking(false)
    }
  }

  const apply = async () => {
    setApplying(true)
    setConfirmOpen(false)
    try {
      const result = await api.applyUpdate()
      notify('Update applied', result.message || 'The server was updated and restarted.', 'success')
      refresh()
      onRefresh()
    } catch (err) {
      notify('Update failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setApplying(false)
    }
  }

  if (loading && !update) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-40 w-full" />
        <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="SteamCMD"
          title={update?.updateAvailable ? 'A new build is waiting' : 'The server is current'}
          description="Updates stop the server, create a pre-update backup, validate the Steam install, and restart the realm."
        />
        <div className="flex gap-2">
          <button type="button" onClick={check} disabled={checking} className="btn-ghost">
            <RefreshCw size={15} className={checking ? 'animate-spin' : ''} /> Check for updates
          </button>
          {update?.updateAvailable && (
            <button type="button" onClick={() => setConfirmOpen(true)} disabled={applying} className="btn-primary">
              <Zap size={15} /> Apply update
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="glass flex items-start gap-3 border-blood/20 bg-blood/[0.03] px-4 py-3 text-xs text-[#e9a193]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>{error instanceof Error ? error.message : String(error)}</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="relative overflow-hidden">
          <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-rune/[0.05] blur-2xl" />
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="label">Installed build</div>
              <div className="mt-2 font-display text-4xl font-semibold tracking-tight text-[#f1e9d7]">{update?.currentBuild || '—'}</div>
              <div className="mt-2 flex items-center gap-2 text-xs text-mist/45"><Server size={12} /> Public branch</div>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-frost/15 bg-frost/[0.05] text-frost/75"><Server size={19} /></span>
          </div>
          <div className="mt-6 space-y-2 border-t border-white/[0.06] pt-4 text-[11px] text-mist/45">
            <div className="flex justify-between gap-3"><span>Latest build</span><span className="text-mist/75">{update?.latestBuild || 'Not checked'}</span></div>
            <div className="flex justify-between gap-3"><span>Last checked</span><span className="text-mist/75">{formatRelative(update?.lastChecked)}</span></div>
            <div className="flex justify-between gap-3"><span>Status</span><span className={update?.updateAvailable ? 'text-gold' : 'text-emerald-300/80'}>{update?.updateAvailable ? 'Update available' : 'Up to date'}</span></div>
          </div>
        </Card>

        <Card className="relative overflow-hidden">
          <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-emerald-500/[0.04] blur-2xl" />
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="label">Latest public build</div>
              <div className="mt-2 font-display text-4xl font-semibold tracking-tight text-[#f1e9d7]">{update?.latestBuild || '—'}</div>
              <div className="mt-2 flex items-center gap-2 text-xs text-mist/45"><DownloadCloud size={12} /> SteamCMD app 896660</div>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-rune/15 bg-rune/[0.05] text-rune/75"><DownloadCloud size={19} /></span>
          </div>
          <div className="mt-6 flex items-start gap-3 rounded-xl border border-white/[0.055] bg-black/15 px-3 py-3 text-[11px] leading-relaxed text-mist/45">
            <Clock size={14} className="mt-0.5 shrink-0 text-mist/35" />
            {update?.lastChecked ? `Checked ${formatDateTime(update.lastChecked)}` : 'No update check has run yet. Run one now to compare builds.'}
          </div>
          <a
            href="https://store.steampowered.com/news/app/892970"
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-rune/65 transition hover:text-gold"
          >
            Valheim patch notes <ExternalLink size={11} />
          </a>
        </Card>
      </div>

      <Card>
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/75"><ShieldCheck size={15} /></span>
          <div>
            <div className="text-sm font-medium text-[#eee7d6]">How the update runs</div>
            <div className="text-[10px] text-mist/40">Safe by default</div>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          {[
            ['01', 'Safety backup', 'A pre-update snapshot is written to the host archive.'],
            ['02', 'Stop server', 'Players are disconnected and the world is closed cleanly.'],
            ['03', 'SteamCMD', 'The install is validated and updated for app 896660.'],
            ['04', 'Restart', 'The server starts again and the dashboard reconnects.'],
          ].map(([step, title, text]) => (
            <div key={step} className="rounded-xl border border-white/[0.055] bg-black/10 p-3.5">
              <div className="font-mono text-[10px] text-rune/45">{step}</div>
              <div className="mt-2 text-xs font-medium text-[#e9e2d1]">{title}</div>
              <div className="mt-1 text-[10px] leading-relaxed text-mist/40">{text}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-mist/35">
          <span className="flex items-center gap-1.5"><Archive size={11} /> Pre-update backup</span>
          <span className="flex items-center gap-1.5"><CheckCircle2 size={11} /> Validated install</span>
          <span className="flex items-center gap-1.5"><Clock size={11} /> Usually 1–5 minutes</span>
          <span className="ml-auto flex items-center gap-1.5"><RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} /> Auto-refresh every minute</span>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={apply}
        busy={applying}
        title={`Update to build ${update?.latestBuild || 'latest'}?`}
        description="The server will stop, create a pre-update backup, run SteamCMD, and restart. Players online will be disconnected."
        confirmLabel="Back up & update"
      >
        <div className="space-y-2 rounded-xl border border-rune/10 bg-rune/[0.03] px-3 py-3 text-[11px] leading-relaxed text-rune/65">
          <div className="flex items-center gap-2"><Archive size={12} /> A pre-update backup is created automatically.</div>
          <div className="flex items-center gap-2"><ShieldCheck size={12} /> The update uses the same SteamCMD flow as the host script.</div>
        </div>
      </ConfirmDialog>
    </div>
  )
}
