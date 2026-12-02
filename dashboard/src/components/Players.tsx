import { useMemo, useState } from 'react'
import {
  Ban,
  Clock,
  EyeOff,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  UserX,
  Users,
  WifiOff,
} from 'lucide-react'
import type { Player, Status } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatDuration, formatRelative } from '../lib/utils'
import { Avatar, Card, ConfirmDialog, EmptyState, SectionHeader } from './ui'
import { PlayerDetailsModal } from './PlayerDetails'

export function Players({
  status,
  notify,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const { data, error, loading, refresh, refreshing } = useAsync(() => api.players(), [], { interval: 10000 })
  const players = data?.players || status?.players || []
  const online = useMemo(() => players.filter((player) => player.online), [players])
  const [pending, setPending] = useState<{ player: Player; action: 'kick' | 'ban' | 'forget' } | null>(null)
  const [detailsPlayer, setDetailsPlayer] = useState<Player | null>(null)
  const [busy, setBusy] = useState(false)

  const execute = async () => {
    if (!pending) return
    const identity = pending.player.playerId || pending.player.steamId || pending.player.name
    setBusy(true)
    try {
      if (pending.action === 'kick') {
        await api.kickPlayer(pending.player.name)
        notify('Player kicked', `${pending.player.name} was removed from the realm.`, 'success')
      } else if (pending.action === 'ban') {
        await api.banPlayer(pending.player.name)
        notify('Player banned', `${pending.player.name} was added to the ban list.`, 'success')
      } else {
        await api.forgetPlayer(identity)
        notify(
          'Removed from view',
          `${pending.player.name} was hidden from the roster. They will reappear if they join again.`,
          'success',
        )
      }
      setPending(null)
      refresh()
    } catch (err) {
      notify('Action failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const rconReady = Boolean(status?.rcon.connected)
  const offline = !status

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Mead hall"
          title={online.length ? `${online.length} ${online.length === 1 ? 'Viking' : 'Vikings'} in the realm` : 'The mead hall is quiet'}
          description="Live presence, player details, and admin list changes come from the server-side RCON plugin. No client mods are needed."
        />
        <button type="button" onClick={refresh} disabled={refreshing} className="btn-ghost">
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {!rconReady && (
        <Card className="border-rune/15 bg-rune/[0.025]">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rune/20 bg-rune/[0.06] text-rune/80">
              <WifiOff size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[#eee6d3]">Live player list needs RCON</div>
              <p className="mt-1 text-xs leading-relaxed text-mist/50">
                The server is running, but the optional RCON plugin is not connected. Install it from the host to see live players, kick, ban, and send console commands. Crossplay stays enabled and players never install anything.
              </p>
              <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 font-mono text-[10px] text-mist/55">
                sudo bash /path/to/kit/deploy/install-rcon.sh
              </div>
            </div>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-frost/15 bg-frost/[0.05] text-frost/75">
              <Users size={15} />
            </span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Player roster</div>
              <div className="text-[10px] text-mist/40">{players.length} known · {online.length} online</div>
            </div>
          </div>
          {!rconReady && <span className="chip-rune"><ShieldAlert size={11} /> Presence unavailable</span>}
        </div>

        {loading && !players.length ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-mist/40">
            <Loader2 size={14} className="animate-spin" /> Reading the mead hall…
          </div>
        ) : error && !players.length ? (
          <EmptyState
            icon={<WifiOff size={20} />}
            title="Could not read the player list"
            description={error instanceof Error ? error.message : String(error)}
            className="m-5 border-white/[0.06]"
          />
        ) : players.length ? (
          <div className="divide-y divide-white/[0.045]">
            <div className="hidden grid-cols-[minmax(0,1fr)_120px_120px_120px] gap-4 px-5 py-2.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-mist/30 md:grid">
              <span>Viking</span>
              <span>Platform</span>
              <span>Session</span>
              <span className="text-right">Actions</span>
            </div>
            {players.map((player) => (
              <div key={player.playerId || player.steamId || player.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 transition hover:bg-white/[0.018] md:grid-cols-[minmax(0,1fr)_120px_120px_120px]">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="relative">
                    <Avatar name={player.name} />
                    <span
                      className={cn(
                        'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#0b1210]',
                        player.online ? 'bg-emerald-400' : 'bg-mist/35',
                      )}
                    />
                  </div>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => setDetailsPlayer(player)}
                      className="truncate text-left text-sm font-medium text-[#ece5d4] transition hover:text-gold"
                      title={`View ${player.name}'s details`}
                    >
                      {player.name}
                    </button>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-mist/40 md:hidden">
                      <Clock size={10} /> {formatDuration(player.sessionSeconds)}
                    </div>
                  </div>
                </div>
                <div className="hidden text-xs text-mist/55 md:block">
                  {player.platform || 'Unknown'}
                  {!player.online && player.lastSeen && <div className="mt-0.5 text-[10px] text-mist/35">Seen {formatRelative(player.lastSeen)}</div>}
                </div>
                <div className="hidden items-center gap-1.5 text-xs text-mist/55 md:flex">
                  <Clock size={11} className="text-mist/30" /> {player.online ? formatDuration(player.sessionSeconds) : '—'}
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDetailsPlayer(player)}
                    className="btn-icon h-8 w-8 hover:border-frost/25 hover:text-frost"
                    title={`Details for ${player.name}`}
                    aria-label={`Details for ${player.name}`}
                  >
                    <Info size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={!player.online || !rconReady}
                    onClick={() => setPending({ player, action: 'kick' })}
                    className="btn-icon h-8 w-8"
                    title={`Kick ${player.name}`}
                    aria-label={`Kick ${player.name}`}
                  >
                    <UserX size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={!rconReady}
                    onClick={() => setPending({ player, action: 'ban' })}
                    className="btn-icon h-8 w-8 hover:border-blood/30 hover:text-[#e9a193]"
                    title={`Ban ${player.name}`}
                    aria-label={`Ban ${player.name}`}
                  >
                    <Ban size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={player.online}
                    onClick={() => setPending({ player, action: 'forget' })}
                    className="btn-icon h-8 w-8 hover:border-mist/25 hover:text-mist"
                    title={player.online ? 'Online players reappear automatically' : `Remove ${player.name} from view`}
                    aria-label={`Remove ${player.name} from view`}
                  >
                    <EyeOff size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Users size={20} />}
            title="No players online"
            description={rconReady ? 'The realm is quiet. Players will appear here when they join.' : 'Connect RCON to see live players.'}
            className="m-5 border-white/[0.06]"
          />
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-4">
          <div className="label">Server state</div>
          <div className="mt-1 text-sm text-mist/70">{offline ? 'Agent offline' : status?.service.state === 'running' ? 'Accepting connections' : 'Not accepting connections'}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Crossplay</div>
          <div className="mt-1 text-sm text-mist/70">{status?.config.crossplay ? 'Enabled — console & PC' : 'Disabled'}</div>
        </Card>
        <Card className="p-4">
          <div className="label">Join port</div>
          <div className="mt-1 font-mono text-sm text-mist/70">{status?.config.serverPort || 2456}</div>
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        onConfirm={execute}
        busy={busy}
        tone={pending?.action === 'ban' ? 'danger' : 'primary'}
        title={
          pending?.action === 'ban'
            ? `Ban ${pending?.player.name}?`
            : pending?.action === 'forget'
              ? `Remove ${pending?.player.name} from view?`
              : `Kick ${pending?.player.name}?`
        }
        description={
          pending?.action === 'ban'
            ? 'The player will be removed and added to the server ban list. This is persisted on the server.'
            : pending?.action === 'forget'
              ? 'This only hides the player from the dashboard roster. It does not kick, ban, or delete any save data. They will reappear if they join again.'
              : 'The player will be disconnected. They can rejoin unless you ban them.'
        }
        confirmLabel={
          pending?.action === 'ban'
            ? 'Ban player'
            : pending?.action === 'forget'
              ? 'Remove from view'
              : 'Kick player'
        }
      />

      <PlayerDetailsModal
        player={detailsPlayer}
        open={Boolean(detailsPlayer)}
        onClose={() => setDetailsPlayer(null)}
        notify={notify}
        onChanged={refresh}
      />
    </div>
  )
}
