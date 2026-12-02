import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Globe2,
  Info,
  KeyRound,
  Loader2,
  Network,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Terminal,
  Wifi,
} from 'lucide-react'
import type { ServerConfig, Status } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatDuration } from '../lib/utils'
import { Card, ConfirmDialog, EmptyState, Field, SectionHeader, Skeleton, Toggle } from './ui'

const PRESETS = [
  { value: 'normal', label: 'Normal — the intended Viking journey' },
  { value: 'casual', label: 'Casual — gentler combat, more resources' },
  { value: 'hard', label: 'Hard — tougher foes, harsher world' },
  { value: 'hardcore', label: 'Hardcore — death has consequences' },
  { value: 'immersive', label: 'Immersive — no map, no portals' },
]

function worldKeySet(value?: string): Set<string> {
  return new Set((value || '').split(',').map((key) => key.trim().toLowerCase()).filter(Boolean))
}

function withWorldKey(value: string | undefined, key: string, enabled: boolean): string {
  const keys = [...worldKeySet(value)]
  const next = enabled ? [...new Set([...keys, key])] : keys.filter((item) => item !== key)
  return next.join(',')
}

export function World({
  status,
  notify,
  onRefresh,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onRefresh: () => void
}) {
  const { data, error, loading, refresh } = useAsync(() => api.config(), [])
  const [form, setForm] = useState<ServerConfig | null>(null)
  const [savedForm, setSavedForm] = useState<ServerConfig | null>(null)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [restartRequired, setRestartRequired] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const loadedRef = useRef(false)

  useEffect(() => {
    if (data?.config && !loadedRef.current) {
      setForm(data.config)
      setSavedForm(data.config)
      loadedRef.current = true
    }
  }, [data])

  const update = <K extends keyof ServerConfig>(key: K, value: ServerConfig[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current))
  }

  const doSave = async (restart: boolean) => {
    if (!form) return
    setSaving(true)
    setConfirmOpen(false)
    try {
      if (restart) {
        try {
          await api.createBackup('Safety backup before applying settings')
        } catch {
          notify('Backup skipped', 'Could not create the pre-restart backup; continuing with the restart.', 'info')
        }
      }
      const body = {
        ...form,
        ...(password ? { serverPass: password } : {}),
        restart,
      }
      const result = await api.saveConfig(body)
      setForm(result.config)
      setSavedForm(result.config)
      setPassword('')
      setRestartRequired(!restart)
      notify(
        restart ? 'Settings applied' : 'Settings saved',
        restart ? 'The server restarted with the new settings.' : 'Restart the server when you are ready to apply the changes.',
        'success',
      )
      refresh()
      onRefresh()
    } catch (err) {
      notify('Could not save settings', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  if (loading && !form) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 w-full" />
        <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-[320px]" /><Skeleton className="h-[320px]" /></div>
      </div>
    )
  }

  if (!form) {
    return (
      <EmptyState
        icon={<ShieldAlert size={20} />}
        title="Settings need the host agent"
        description={error instanceof Error ? error.message : 'Install and start valheim-agent, then connect the dashboard from Settings.'}
        action={<button type="button" className="btn-primary" onClick={() => window.location.hash = '/settings'}>Open agent settings</button>}
      />
    )
  }

  const state = status?.service.state || 'unknown'
  const dirty = Boolean(password) || Boolean(form && savedForm && JSON.stringify(form) !== JSON.stringify(savedForm))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="World & settings"
          title="Shape the realm"
          description="These values are written to /etc/valheim/server.env and used by the refactored start script. Some changes need a restart."
        />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => doSave(false)} disabled={saving} className="btn-ghost">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save changes
          </button>
          <button type="button" onClick={() => setConfirmOpen(true)} disabled={saving || state !== 'running'} className="btn-primary">
            <RefreshCw size={15} /> Save & restart
          </button>
        </div>
      </div>

      {restartRequired && (
        <div className="glass flex items-start gap-3 border-rune/15 bg-rune/[0.03] px-4 py-3 text-xs text-rune/75">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>Settings are saved but not live yet. Restart the server to apply them.</span>
        </div>
      )}

      {dirty && !restartRequired && (
        <div className="glass flex items-start gap-3 border-gold/15 bg-gold/[0.03] px-4 py-3 text-xs text-gold/75">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>Unsaved changes — click <strong className="font-semibold">Save changes</strong> or <strong className="font-semibold">Save &amp; restart</strong> to apply them. Keep items needs a restart.</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/80"><Globe2 size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Identity</div>
              <div className="text-[10px] text-mist/40">How the realm presents itself</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Server name" hint="Visible in the server browser">
              <input className="input" value={form.serverName} onChange={(event) => update('serverName', event.target.value)} maxLength={64} />
            </Field>
            <Field label="World name" hint="The save folder name">
              <input className="input" value={form.worldName} onChange={(event) => update('worldName', event.target.value)} maxLength={64} />
            </Field>
            <Field
              label="Server password"
              hint={form.serverPassSet ? 'A password is set — leave blank to keep it' : 'Required, at least 5 characters'}
            >
              <div className="relative">
                <input
                  className="input pr-10"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={form.serverPassSet ? '••••••••  (unchanged)' : 'Choose a strong password'}
                  autoComplete="new-password"
                />
                <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mist/35 hover:text-mist/70" aria-label="Toggle password visibility">
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </Field>
            <Toggle
              checked={form.serverPublic}
              onChange={(value) => update('serverPublic', value)}
              label="Public server listing"
              description="Show the server in the public browser. LAN join works either way."
            />
            <Toggle
              checked={form.crossplay}
              onChange={(value) => update('crossplay', value)}
              label="Crossplay"
              description="Keep enabled for Xbox / Game Pass players. This is the current live setting."
            />
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-frost/15 bg-frost/[0.05] text-frost/80"><Network size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Network & RCON</div>
              <div className="text-[10px] text-mist/40">Ports and the server-side console bridge</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Game port" hint="UDP 2456–2458 are used">
              <input className="input" type="number" min={1024} max={65535} value={form.serverPort} onChange={(event) => update('serverPort', Number(event.target.value))} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="RCON port" hint="TCP, localhost only">
                <input className="input" type="number" min={1024} max={65535} value={form.rconPort || 2460} onChange={(event) => update('rconPort', Number(event.target.value))} />
              </Field>
              <div className="flex items-end pb-0.5">
                <span className={cn('chip w-full justify-center', form.rconEnabled ? 'chip-green' : 'chip-muted')}>
                  <Terminal size={11} /> {form.rconEnabled ? 'RCON on' : 'RCON off'}
                </span>
              </div>
            </div>
            <Toggle
              checked={form.rconEnabled}
              onChange={(value) => update('rconEnabled', value)}
              label="Enable server-side RCON"
              description="Requires the BepInEx + ValheimRcon plugin installed on the host. Players do not install anything."
            />
            <div className="flex items-start gap-2 rounded-xl border border-rune/10 bg-rune/[0.025] px-3 py-2.5 text-[10px] leading-relaxed text-rune/60">
              <Info size={13} className="mt-0.5 shrink-0" />
              RCON is bound to 127.0.0.1 and only the host agent can reach it. It is never exposed to the LAN or internet.
            </div>
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/80"><Save size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Saves & backups</div>
              <div className="text-[10px] text-mist/40">Rhythm and retention</div>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Autosave interval" hint={formatDuration(form.saveInterval)}>
              <input className="input" type="number" min={60} max={86400} step={60} value={form.saveInterval} onChange={(event) => update('saveInterval', Number(event.target.value))} />
            </Field>
            <Field label="Native backups kept" hint="Valheim rotation">
              <input className="input" type="number" min={1} max={20} value={form.backups} onChange={(event) => update('backups', Number(event.target.value))} />
            </Field>
            <Field label="Short backup interval" hint="Minutes · 0 disables">
              <input className="input" type="number" min={0} max={10080} value={form.backupsShort || 0} onChange={(event) => update('backupsShort', Number(event.target.value))} />
            </Field>
            <Field label="Long backup interval" hint="Minutes · 0 disables">
              <input className="input" type="number" min={0} max={43200} value={form.backupsLong || 0} onChange={(event) => update('backupsLong', Number(event.target.value))} />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Save directory" hint="Read-only in the dashboard">
              <input className="input font-mono text-xs opacity-70" value={form.saveDir} readOnly />
            </Field>
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-frost/15 bg-frost/[0.05] text-frost/80"><Wifi size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">World modifiers</div>
              <div className="text-[10px] text-mist/40">Preset and fine-grained rules</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="World preset">
              <select className="select" value={form.worldPreset || 'normal'} onChange={(event) => update('worldPreset', event.target.value)}>
                {PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
              </select>
            </Field>
            <Toggle
              checked={worldKeySet(form.worldKeys).has('deathkeepinventory')}
              onChange={(value) => update('worldKeys', withWorldKey(form.worldKeys, 'deathkeepinventory', value))}
              label="Keep items after death"
              description="Server-side Valheim world key: no tombstone is created and the whole inventory is kept. Players install nothing. Turn off to return to the world preset."
            />
            <div className="flex items-start gap-2 rounded-xl border border-rune/10 bg-rune/[0.025] px-3 py-2.5 text-[10px] leading-relaxed text-rune/60">
              <Info size={13} className="mt-0.5 shrink-0" />
              Valheim's official Casual death penalty only keeps equipped gear. This switch uses the hidden <span className="font-mono">DeathKeepInventory</span> world key to keep everything, and needs a server restart.
            </div>
            <Field label="Modifiers" hint="Comma-separated key=value pairs">
              <textarea
                className="input min-h-[92px] resize-y font-mono text-xs"
                value={form.worldModifiers || ''}
                onChange={(event) => update('worldModifiers', event.target.value)}
                placeholder="combat=normal,deathpenalty=casual,resources=more"
              />
            </Field>
            <Field label="Extra launch arguments" hint="Advanced · passed verbatim">
              <textarea
                className="input min-h-[72px] resize-y font-mono text-xs"
                value={form.extraArgs || ''}
                onChange={(event) => update('extraArgs', event.target.value)}
                placeholder="-instanceid ..."
              />
            </Field>
          </div>
        </Card>
      </div>

      <Card className="border-rune/10 bg-rune/[0.02]">
        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/75"><KeyRound size={15} /></span>
          <div>
            <div className="text-sm font-medium text-[#eee6d3]">RCON + crossplay safety</div>
            <p className="mt-1 text-xs leading-relaxed text-mist/50">
              Crossplay and BepInEx can conflict. Test the RCON install on a staged copy first. If the server refuses to start, run the disable script to return to the vanilla start script and keep the server online. No player ever needs a mod.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 font-mono text-[10px] text-mist/50">
              <span className="rounded-md border border-white/[0.06] bg-black/20 px-2 py-1">sudo bash .../install-rcon.sh</span>
              <span className="rounded-md border border-white/[0.06] bg-black/20 px-2 py-1">sudo bash .../disable-rcon.sh</span>
            </div>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.055] bg-white/[0.02] px-4 py-3 text-[11px] text-mist/40">
        <span className="flex items-center gap-2"><Server size={13} /> {status?.config.serverName || form.serverName} · {state}</span>
        <span className="flex items-center gap-2"><Wifi size={13} /> Crossplay {form.crossplay ? 'enabled' : 'disabled'} · public {form.serverPublic ? 'yes' : 'no'}</span>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => doSave(true)}
        busy={saving}
        title="Apply settings and restart?"
        description="A safety backup will be created first. Players currently online will be disconnected while the server restarts."
        confirmLabel="Back up & restart"
      >
        <div className="rounded-xl border border-rune/10 bg-rune/[0.03] px-3 py-2.5 text-xs leading-relaxed text-rune/70">
          The server usually returns within 20–60 seconds. The dashboard will reconnect automatically.
        </div>
      </ConfirmDialog>
    </div>
  )
}
