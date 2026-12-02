import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  DownloadCloud,
  ExternalLink,
  GitBranch,
  Loader2,
  Package,
  Pin,
  RefreshCw,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import type { ServerVersion, Status, VersionOption } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { formatDateTime, formatRelative } from '../lib/utils'
import { Card, ConfirmDialog, Field, SectionHeader, Skeleton } from './ui'

function shortManifest(manifest?: string) {
  if (!manifest) return '—'
  return manifest.length > 12 ? `${manifest.slice(0, 8)}…${manifest.slice(-4)}` : manifest
}

export function Updates({
  status,
  notify,
  onRefresh,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onRefresh: () => void
}) {
  const {
    data: updateData,
    error: updateError,
    loading: updateLoading,
    refresh: refreshUpdate,
    refreshing,
  } = useAsync(() => api.updates(), [], { interval: 60000 })
  const {
    data: versionData,
    error: versionError,
    loading: versionLoading,
    refresh: refreshVersion,
  } = useAsync(() => api.versions(), [], { interval: 60000 })
  const update = updateData?.update || status?.update
  const version: ServerVersion | undefined = versionData?.version

  const [selected, setSelected] = useState('')
  const [customManifest, setCustomManifest] = useState('')
  const [customLabel, setCustomLabel] = useState('')
  const [branchPassword, setBranchPassword] = useState('')
  const [checking, setChecking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [applying, setApplying] = useState(false)

  const currentId = useMemo(
    () => version?.options.find((option) => option.current)?.id || 'latest',
    [version],
  )

  useEffect(() => {
    if (!selected) setSelected(currentId)
  }, [currentId, selected])

  const customOption: VersionOption = {
    id: 'custom',
    channel: 'manifest',
    label: customLabel.trim() || (customManifest.trim() ? `Manifest ${shortManifest(customManifest.trim())}` : 'Custom build'),
    version: customLabel.trim() || undefined,
    manifest: customManifest.trim() || undefined,
    note: 'Download a specific Linux depot manifest with SteamCMD. SteamDB lists the IDs.',
  }
  const selectedOption = selected === 'custom' ? customOption : version?.options.find((option) => option.id === selected)

  const pinned = Boolean(version?.pinned)
  const installedLabel = version?.version || version?.label || update?.currentBuild || '—'
  const title = pinned
    ? `Pinned to ${version?.version || version?.build || 'a fixed build'}`
    : update?.updateAvailable
      ? 'A new build is waiting'
      : 'The server is current'
  const description = pinned
    ? 'Automatic updates are paused until you return to the latest stable channel. Players must run the same Valheim version.'
    : 'Updates stop the server, create a pre-update backup, and restart the realm. You can also switch to an older build.'

  const check = async () => {
    setChecking(true)
    try {
      const result = await api.checkUpdates()
      notify(
        result.update.updateAvailable ? 'Update available' : 'Version check complete',
        result.update.updateAvailable
          ? `Build ${result.update.latestBuild} is available. You are on ${result.update.currentBuild}.`
          : `Latest stable build is ${result.update.latestBuild || 'unknown'}.`,
        result.update.updateAvailable ? 'info' : 'success',
      )
      refreshUpdate()
      refreshVersion()
      onRefresh()
    } catch (err) {
      notify('Update check failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setChecking(false)
    }
  }

  const openApply = (id: string) => {
    setSelected(id)
    setConfirmOpen(true)
  }

  const apply = async () => {
    if (!selectedOption) return
    if (selectedOption.channel === 'manifest' && !/^\d{10,20}$/.test(customManifest.trim() || selectedOption.manifest || '')) {
      notify('Manifest looks wrong', 'Paste the numeric Linux depot manifest ID from SteamDB.', 'error')
      return
    }
    if (selectedOption.channel === 'branch' && selectedOption.passwordRequired && !branchPassword) {
      notify('Password required', 'This Steam branch needs the branch password before it can be installed.', 'error')
      return
    }
    setApplying(true)
    try {
      const result = await api.applyVersion({
        channel: selectedOption.channel,
        branch: selectedOption.branch,
        manifest: selectedOption.channel === 'manifest' ? selectedOption.manifest : undefined,
        version: selectedOption.channel === 'manifest' ? customLabel.trim() || undefined : undefined,
        password: selectedOption.channel === 'branch' ? branchPassword || undefined : undefined,
      })
      setConfirmOpen(false)
      setBranchPassword('')
      setCustomManifest('')
      setCustomLabel('')
      setSelected('')
      notify('Version changed', result.message || 'The server was restarted on the selected build.', 'success')
      refreshVersion()
      refreshUpdate()
      onRefresh()
    } catch (err) {
      notify('Version change failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setApplying(false)
    }
  }

  if ((updateLoading || versionLoading) && !version && !update) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-40 w-full" />
        <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
      </div>
    )
  }

  const error = versionError || updateError
  const pendingVersion = selected === 'custom' ? customOption : version?.options.find((option) => option.id === selected)
  const downgrade = Boolean(
    pendingVersion &&
      pendingVersion.channel !== 'latest' &&
      version?.build &&
      pendingVersion.build &&
      String(pendingVersion.build) !== String(version.build),
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader eyebrow="SteamCMD" title={title} description={description} />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={check} disabled={checking} className="btn-ghost">
            <RefreshCw size={15} className={checking ? 'animate-spin' : ''} /> Check for updates
          </button>
          {!pinned && update?.updateAvailable && (
            <button type="button" onClick={() => openApply('latest')} disabled={applying} className="btn-primary">
              <Zap size={15} /> Apply update
            </button>
          )}
          {pinned && (
            <button type="button" onClick={() => openApply('latest')} disabled={applying} className="btn-primary">
              <DownloadCloud size={15} /> Return to latest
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
              <div className="label">Installed version</div>
              <div className="mt-2 font-display text-4xl font-semibold tracking-tight text-[#f1e9d7]">{installedLabel}</div>
              <div className="mt-2 flex items-center gap-2 text-xs text-mist/45">
                {pinned ? <Pin size={12} /> : <Server size={12} />}
                {pinned
                  ? version?.channel === 'branch'
                    ? `Steam branch ${version.branch}`
                    : 'Pinned depot manifest'
                  : 'Latest stable channel'}
              </div>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-frost/15 bg-frost/[0.05] text-frost/75">
              {pinned ? <Pin size={19} /> : <Server size={19} />}
            </span>
          </div>
          <div className="mt-6 space-y-2 border-t border-white/[0.06] pt-4 text-[11px] text-mist/45">
            <div className="flex justify-between gap-3"><span>Build</span><span className="font-mono text-mist/75">{version?.build || update?.currentBuild || '—'}</span></div>
            <div className="flex justify-between gap-3"><span>Manifest</span><span className="font-mono text-mist/75" title={version?.installed?.manifest}>{shortManifest(version?.installed?.manifest)}</span></div>
            <div className="flex justify-between gap-3"><span>Latest stable</span><span className="text-mist/75">{version?.latest?.version || version?.latest?.build || update?.latestBuild || 'Not checked'}</span></div>
            <div className="flex justify-between gap-3">
              <span>Status</span>
              <span className={pinned ? 'text-gold' : update?.updateAvailable ? 'text-gold' : 'text-emerald-300/80'}>
                {pinned ? 'Pinned — auto-updates paused' : update?.updateAvailable ? 'Update available' : 'Up to date'}
              </span>
            </div>
          </div>
        </Card>

        <Card className="relative overflow-hidden">
          <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-emerald-500/[0.04] blur-2xl" />
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="label">Server version</div>
              <div className="mt-1 text-xs leading-relaxed text-mist/45">
                Pick the build your players run. Older builds are installed from Steam branches or a pinned depot manifest.
              </div>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-rune/15 bg-rune/[0.05] text-rune/75">
              <GitBranch size={19} />
            </span>
          </div>

          <div className="mt-5 space-y-3">
            <Field label="Version" hint="SteamCMD">
              <select className="select w-full" value={selected || currentId} onChange={(event) => setSelected(event.target.value)}>
                {version?.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                    {option.current ? ' — current' : ''}
                  </option>
                ))}
                <option value="custom">Custom build (manifest ID)…</option>
              </select>
            </Field>

            {selected === 'custom' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Manifest ID" hint="SteamDB" required>
                  <input
                    className="input w-full font-mono"
                    inputMode="numeric"
                    placeholder="e.g. 6965848522742639928"
                    value={customManifest}
                    onChange={(event) => setCustomManifest(event.target.value.replace(/[^0-9]/g, ''))}
                  />
                </Field>
                <Field label="Version label" hint="optional">
                  <input
                    className="input w-full"
                    placeholder="e.g. 1.0.21"
                    value={customLabel}
                    onChange={(event) => setCustomLabel(event.target.value)}
                  />
                </Field>
              </div>
            )}

            {selectedOption?.channel === 'branch' && selectedOption.passwordRequired && (
              <Field label="Branch password" hint="required">
                <input
                  className="input w-full"
                  type="password"
                  autoComplete="off"
                  value={branchPassword}
                  onChange={(event) => setBranchPassword(event.target.value)}
                />
              </Field>
            )}

            {selectedOption?.note && <p className="text-[11px] leading-relaxed text-mist/40">{selectedOption.note}</p>}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setConfirmOpen(true)}
                disabled={applying || selectedOption?.current}
              >
                {selectedOption?.current ? <CheckCircle2 size={15} /> : <DownloadCloud size={15} />}
                {selectedOption?.current ? 'Already installed' : 'Apply version'}
              </button>
              <a
                href="https://steamdb.info/depot/896661/manifests/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[11px] text-rune/65 transition hover:text-gold"
              >
                Depot manifests <ExternalLink size={11} />
              </a>
            </div>
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/75"><ShieldCheck size={15} /></span>
          <div>
            <div className="text-sm font-medium text-[#eee7d6]">How a version change runs</div>
            <div className="text-[10px] text-mist/40">Safe by default</div>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          {[
            ['01', 'Safety backup', 'A pre-change snapshot is written to the host archive.'],
            ['02', 'Stop server', 'Players are disconnected and the world is closed cleanly.'],
            ['03', 'SteamCMD', 'The selected branch or pinned depot manifest is installed.'],
            ['04', 'Restart', 'The server starts on the selected version and the dashboard reconnects.'],
          ].map(([step, title, text]) => (
            <div key={step} className="rounded-xl border border-white/[0.055] bg-black/10 p-3.5">
              <div className="font-mono text-[10px] text-rune/45">{step}</div>
              <div className="mt-2 text-xs font-medium text-[#e9e2d1]">{title}</div>
              <div className="mt-1 text-[10px] leading-relaxed text-mist/40">{text}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-mist/35">
          <span className="flex items-center gap-1.5"><Archive size={11} /> Pre-change backup</span>
          <span className="flex items-center gap-1.5"><Package size={11} /> Branch or manifest</span>
          <span className="flex items-center gap-1.5"><Clock size={11} /> A manifest download is about 2 GB</span>
          <span className="ml-auto flex items-center gap-1.5"><RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} /> Auto-refresh every minute</span>
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={apply}
        busy={applying}
        title={pendingVersion ? `Switch to ${pendingVersion.label}?` : 'Change server version?'}
        description="The server will stop, create a pre-change backup, install the selected version, and restart. Players online will be disconnected."
        confirmLabel="Back up & switch"
      >
        <div className="space-y-2 rounded-xl border border-rune/10 bg-rune/[0.03] px-3 py-3 text-[11px] leading-relaxed text-rune/65">
          <div className="flex items-center gap-2"><Archive size={12} /> A pre-change backup is created automatically.</div>
          <div className="flex items-center gap-2"><ShieldCheck size={12} /> Every connected player must run the same Valheim version.</div>
          {downgrade && (
            <div className="flex items-start gap-2 text-gold/80">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              This is a downgrade. Worlds and characters saved by a newer build may not load; the backup is your rollback.
            </div>
          )}
          {pendingVersion?.channel === 'manifest' && (
            <div className="flex items-start gap-2">
              <Package size={12} className="mt-0.5 shrink-0" /> The pinned manifest is downloaded with SteamCMD and copied over the server files. BepInEx and RCON files are kept.
            </div>
          )}
        </div>
      </ConfirmDialog>

      {version?.lastChecked && (
        <div className="flex items-center justify-end gap-2 text-[10px] text-mist/30">
          <Clock size={11} /> Steam checked {formatDateTime(version.lastChecked)} ({formatRelative(version.lastChecked)})
        </div>
      )}
    </div>
  )
}
