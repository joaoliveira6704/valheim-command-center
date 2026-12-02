import { useState } from 'react'
import {
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  UserRound,
} from 'lucide-react'
import type { Player } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatDuration } from '../lib/utils'
import { Avatar, ConfirmDialog, Modal } from './ui'

function Detail({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="rounded-xl border border-white/[0.055] bg-black/20 px-3.5 py-3">
      <div className="label">{label}</div>
      <div className={cn('mt-1.5 break-words text-sm text-[#e7dfcd]', mono && 'font-mono text-xs')}>{value}</div>
    </div>
  )
}

export function PlayerDetailsModal({
  player,
  open,
  onClose,
  notify,
  onChanged,
}: {
  player: Player | null
  open: boolean
  onClose: () => void
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onChanged?: () => void
}) {
  const identity = player ? player.playerId || player.steamId || player.name : ''
  const { data, error, loading, refreshing, refresh } = useAsync(
    () => api.playerDetails(identity),
    [identity],
    { enabled: Boolean(open && identity) },
  )
  const [confirmAdmin, setConfirmAdmin] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  const current = data?.player || player
  const admin = data?.admin ?? current?.admin ?? false

  const applyAdmin = async () => {
    if (confirmAdmin === null || !current) return
    const next = confirmAdmin
    setBusy(true)
    try {
      await api.setPlayerAdmin(current.playerId || current.steamId || current.name, next)
      notify(
        next ? 'Viking promoted' : 'Admin rights removed',
        `${current.name} is ${next ? 'now on the admin list.' : 'no longer on the admin list.'}`,
        'success',
      )
      setConfirmAdmin(null)
      refresh()
      onChanged?.()
    } catch (err) {
      notify('Admin change failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (!player || !current) return null

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        width="max-w-xl"
        title={
          <span className="flex items-center gap-3">
            <Avatar name={current.name} size="sm" />
            <span>{current.name}</span>
          </span>
        }
        description="Live details read from the server-side RCON plugin. No client mods are involved."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn-ghost" onClick={refresh} disabled={refreshing}>
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              className={admin ? 'btn-danger' : 'btn-primary'}
              onClick={() => setConfirmAdmin(!admin)}
              disabled={!current.online}
            >
              {admin ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
              {admin ? 'Remove admin' : 'Make admin'}
            </button>
          </>
        }
      >
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-mist/45">
            <Loader2 size={15} className="animate-spin" /> Asking the server about {current.name}…
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('chip', current.online ? 'chip-green' : 'chip-muted')}>
                {current.online ? 'Online' : 'Offline'}
              </span>
              <span className={cn('chip', admin ? 'chip-rune' : 'chip-muted')}>
                {admin ? 'Admin' : 'Viking'}
              </span>
              {current.platform && <span className="chip chip-green">{current.platform}</span>}
            </div>

            {error && (
              <div className="rounded-lg border border-blood/20 bg-blood/[0.06] px-3.5 py-3 text-xs text-[#e9a193]">
                {error instanceof Error ? error.message : String(error)}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <Detail label="Player / Steam ID" value={current.playerId || current.steamId || 'Unknown'} mono />
              <Detail label="Platform" value={current.platformName || current.platform || 'Unknown'} />
              <Detail
                label="Coordinates"
                value={
                  current.coordinates
                    ? `X ${current.coordinates.x.toFixed(1)} · Y ${current.coordinates.y.toFixed(1)} · Z ${current.coordinates.z.toFixed(1)}`
                    : current.position || 'Unavailable'
                }
                mono={!current.coordinates}
              />
              <Detail
                label="Zone"
                value={current.zone ? `X ${current.zone.x} · Z ${current.zone.z}` : 'Unavailable'}
                mono
              />
              <Detail
                label="Health"
                value={
                  current.hp !== undefined && current.maxHp !== undefined
                    ? `${Math.round(current.hp)} / ${Math.round(current.maxHp)}`
                    : 'Unavailable'
                }
              />
              <Detail label="Session" value={current.online ? formatDuration(current.sessionSeconds) : '—'} />
              <Detail label="Position shared" value={current.publicPosition === undefined ? 'Unknown' : current.publicPosition ? 'Yes' : 'No'} />
              <Detail label="Admin list" value={admin ? 'Yes' : 'No'} />
            </div>

            {data?.raw && (
              <details className="group rounded-xl border border-white/[0.055] bg-black/20">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 text-xs text-mist/55 transition hover:text-mist/80">
                  <MapPin size={12} /> Raw RCON detail
                  <span className="ml-auto text-[10px] text-mist/30">expand</span>
                </summary>
                <pre className="max-h-40 overflow-auto border-t border-white/[0.05] px-3.5 py-3 font-mono text-[10px] leading-relaxed text-mist/50">
                  {data.raw}
                </pre>
              </details>
            )}

            <div className="flex items-start gap-2 rounded-lg border border-frost/10 bg-frost/[0.025] px-3.5 py-3 text-[11px] leading-relaxed text-mist/45">
              <UserRound size={13} className="mt-0.5 shrink-0 text-frost/50" />
              <span>
                Admin rights use Valheim’s <code className="font-mono text-mist/60">adminlist</code>. This does not install cheats or grant devcommands.
              </span>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmAdmin !== null}
        onClose={() => setConfirmAdmin(null)}
        onConfirm={applyAdmin}
        busy={busy}
        tone={confirmAdmin ? 'primary' : 'danger'}
        title={confirmAdmin ? `Make ${current.name} an admin?` : `Remove ${current.name} from admins?`}
        description={
          confirmAdmin
            ? 'The player will be added to the server admin list. This is recorded in the audit log.'
            : 'The player will lose admin rights. This is recorded in the audit log.'
        }
        confirmLabel={confirmAdmin ? 'Make admin' : 'Remove admin'}
      />
    </>
  )
}
