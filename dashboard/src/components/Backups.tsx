import { useMemo, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Clock,
  Download,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import type { Backup, Status } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatBytes, formatDateTime, formatRelative } from '../lib/utils'
import { Card, ConfirmDialog, EmptyState, Modal, SectionHeader } from './ui'

const typeTone: Record<string, string> = {
  manual: 'chip-rune',
  auto: 'chip-muted',
  'pre-update': 'chip-green',
  'pre-restore': 'chip-green',
  unknown: 'chip-muted',
}

export function Backups({
  status,
  notify,
  onRefresh,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onRefresh: () => void
}) {
  const { data, error, loading, refresh, refreshing } = useAsync(() => api.backups(), [])
  const backups = data?.backups || []
  const [createOpen, setCreateOpen] = useState(false)
  const [note, setNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [pending, setPending] = useState<{ type: 'restore' | 'delete'; backup: Backup } | null>(null)
  const [busy, setBusy] = useState(false)

  const totalSize = useMemo(() => backups.reduce((sum, backup) => sum + (backup.sizeBytes || 0), 0), [backups])

  const create = async () => {
    setCreating(true)
    try {
      const result = await api.createBackup(note.trim() || undefined)
      notify('Backup created', result.backup.name, 'success')
      setNote('')
      setCreateOpen(false)
      refresh()
      onRefresh()
    } catch (err) {
      notify('Backup failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setCreating(false)
    }
  }

  const execute = async () => {
    if (!pending) return
    setBusy(true)
    try {
      if (pending.type === 'restore') {
        await api.restoreBackup(pending.backup.id)
        notify('World restored', 'The server restarted with the restored world.', 'success')
      } else {
        await api.deleteBackup(pending.backup.id)
        notify('Backup deleted', pending.backup.name, 'success')
      }
      setPending(null)
      refresh()
      onRefresh()
    } catch (err) {
      notify(pending.type === 'restore' ? 'Restore failed' : 'Delete failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Archives"
          title="Snapshots of the realm"
          description="Manual snapshots and safety copies made before updates, restores and settings changes. Backups live on the host, not inside the dashboard container."
        />
        <div className="flex gap-2">
          <button type="button" onClick={refresh} disabled={refreshing} className="btn-ghost">
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
          <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary">
            <Plus size={15} /> New backup
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-mist/35"><Archive size={12} /> Snapshots</div>
          <div className="mt-1.5 font-display text-2xl text-[#f0e8d6]">{backups.length}</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-mist/35"><HardDrive size={12} /> Total size</div>
          <div className="mt-1.5 font-display text-2xl text-[#f0e8d6]">{formatBytes(totalSize)}</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-mist/35"><Clock size={12} /> Latest</div>
          <div className="mt-1.5 font-display text-2xl text-[#f0e8d6]">{backups[0] ? formatRelative(backups[0].createdAt) : '—'}</div>
        </Card>
      </div>

      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div>
            <div className="text-sm font-medium text-[#eee7d6]">Backup library</div>
            <div className="text-[10px] text-mist/40">{status?.config.worldName || 'World'} · host archive folder</div>
          </div>
          <span className="chip-muted"><ArchiveRestore size={11} /> {status?.lastBackup ? `Last ${formatRelative(status.lastBackup.createdAt)}` : 'No snapshots'}</span>
        </div>

        {loading && !backups.length ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-mist/40"><Loader2 size={14} className="animate-spin" /> Opening the archive…</div>
        ) : error && !backups.length ? (
          <EmptyState
            icon={<Archive size={20} />}
            title="Could not load backups"
            description={error instanceof Error ? error.message : String(error)}
            className="m-5 border-white/[0.06]"
          />
        ) : backups.length ? (
          <div className="divide-y divide-white/[0.045]">
            <div className="hidden grid-cols-[minmax(0,1fr)_100px_100px_150px_130px] gap-4 px-5 py-2.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-mist/30 lg:grid">
              <span>Snapshot</span>
              <span>Type</span>
              <span>Size</span>
              <span>Created</span>
              <span className="text-right">Actions</span>
            </div>
            {backups.map((backup) => (
              <div key={backup.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 transition hover:bg-white/[0.018] lg:grid-cols-[minmax(0,1fr)_100px_100px_150px_130px]">
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs text-[#e9e2d2]">{backup.name}</div>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-mist/35 lg:hidden">
                    <span className={cn('chip px-1.5 py-0.5 text-[8px]', typeTone[backup.type] || 'chip-muted')}>{backup.type}</span>
                    <span>{formatBytes(backup.sizeBytes)}</span>
                    <span>· {formatRelative(backup.createdAt)}</span>
                  </div>
                  {backup.note && <div className="mt-1 truncate text-[10px] text-mist/35">{backup.note}</div>}
                </div>
                <div className="hidden lg:block"><span className={cn('chip px-2 py-0.5 text-[9px]', typeTone[backup.type] || 'chip-muted')}>{backup.type}</span></div>
                <div className="hidden text-xs text-mist/55 lg:block">{formatBytes(backup.sizeBytes)}</div>
                <div className="hidden text-xs text-mist/55 lg:block">{formatDateTime(backup.createdAt)}</div>
                <div className="flex items-center justify-end gap-1">
                  <a
                    href={`/api/backups/${encodeURIComponent(backup.id)}/download`}
                    className="btn-icon h-8 w-8"
                    title="Download backup"
                    aria-label="Download backup"
                  >
                    <Download size={13} />
                  </a>
                  <button type="button" onClick={() => setPending({ type: 'restore', backup })} className="btn-icon h-8 w-8 hover:border-rune/30 hover:text-gold" title="Restore backup" aria-label="Restore backup">
                    <ArchiveRestore size={13} />
                  </button>
                  <button type="button" onClick={() => setPending({ type: 'delete', backup })} className="btn-icon h-8 w-8 hover:border-blood/30 hover:text-[#e9a193]" title="Delete backup" aria-label="Delete backup">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Archive size={20} />}
            title="No backups yet"
            description="Create a manual snapshot before your next adventure. Updates, restores and settings restarts also create safety copies."
            action={<button type="button" className="btn-primary" onClick={() => setCreateOpen(true)}><Plus size={15} /> Create first backup</button>}
            className="m-5 border-white/[0.06]"
          />
        )}
      </Card>

      <div className="rounded-2xl border border-white/[0.055] bg-white/[0.02] px-4 py-3 text-[10px] leading-relaxed text-mist/40">
        Backups are tar.gz archives of the world files and access lists. The agent runs as root on the host and writes to <span className="font-mono text-mist/55">/home/valheim/backups/dashboard</span>. The dashboard container never sees the Docker socket.
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create a backup"
        description="A consistent snapshot of the world and access lists. If RCON is connected, the agent asks the server to save first."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</button>
            <button type="button" className="btn-primary" onClick={create} disabled={creating}>
              {creating ? <Loader2 size={15} className="animate-spin" /> : <Archive size={15} />} Create backup
            </button>
          </>
        }
      >
        <label className="block">
          <span className="mb-2 block text-xs font-medium text-mist/75">Note <span className="text-mist/35">(optional)</span></span>
          <input className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Before the Ashlands expedition" maxLength={200} autoFocus />
        </label>
      </Modal>

      <ConfirmDialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        onConfirm={execute}
        busy={busy}
        tone={pending?.type === 'delete' ? 'danger' : 'primary'}
        title={pending?.type === 'restore' ? 'Restore this world?' : 'Delete this backup?'}
        description={
          pending?.type === 'restore'
            ? 'The server will stop, create a safety backup, replace the current world, and restart. Players online will be disconnected.'
            : 'This permanently removes the archive from the host. This cannot be undone.'
        }
        confirmLabel={pending?.type === 'restore' ? 'Restore & restart' : 'Delete backup'}
      >
        {pending && (
          <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5 font-mono text-[11px] text-mist/60">
            {pending.backup.name}
            <div className="mt-1 text-[10px] text-mist/35">{formatBytes(pending.backup.sizeBytes)} · {formatDateTime(pending.backup.createdAt)}</div>
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
