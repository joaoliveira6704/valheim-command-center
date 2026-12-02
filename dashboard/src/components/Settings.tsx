import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Network,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Terminal,
  UserRound,
  Wifi,
  WifiOff,
} from 'lucide-react'
import type { AuthUser, Settings as SettingsType, Status, TotpStart } from '../types'
import { api, ApiError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn, formatDuration } from '../lib/utils'
import { Card, CopyButton, Field, Modal, SectionHeader, Skeleton, Toggle } from './ui'

export function Settings({
  user,
  status,
  notify,
  onLogout,
  onAuthRefresh,
  onSettingsChanged,
}: {
  user: AuthUser
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
  onLogout: () => void
  onAuthRefresh: () => void
  onSettingsChanged: () => void
}) {
  const { data, loading, refresh } = useAsync(() => api.settings(), [])
  const [form, setForm] = useState<SettingsType | null>(null)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [agentTest, setAgentTest] = useState<{ ok: boolean; message: string } | null>(null)
  const [totpEnabled, setTotpEnabled] = useState(user.totpEnabled)
  const [totpData, setTotpData] = useState<TotpStart | null>(null)
  const [totpCode, setTotpCode] = useState('')
  const [totpBusy, setTotpBusy] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [disablePassword, setDisablePassword] = useState('')
  const loadedRef = useRef(false)

  useEffect(() => {
    if (data?.settings && !loadedRef.current) {
      setForm(data.settings)
      loadedRef.current = true
    }
  }, [data])

  useEffect(() => {
    setTotpEnabled(user.totpEnabled)
  }, [user.totpEnabled])

  const update = <K extends keyof SettingsType>(key: K, value: SettingsType[K]) => {
    setForm((current) => (current ? { ...current, [key]: value } : current))
  }

  const save = async () => {
    if (!form) return
    setSaving(true)
    try {
      const result = await api.saveSettings({
        ...form,
        ...(token.trim() ? { agentToken: token.trim() } : {}),
      })
      setForm(result.settings)
      setToken('')
      notify('Settings saved', 'Dashboard preferences and agent configuration updated.', 'success')
      refresh()
      onSettingsChanged()
    } catch (err) {
      notify('Could not save settings', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const testAgent = async () => {
    setTesting(true)
    try {
      const result = await api.testAgent()
      setAgentTest({ ok: result.ok, message: result.ok ? `Agent online · ${result.status || 'connected'}` : result.message || 'Agent is offline' })
      notify(result.ok ? 'Agent connected' : 'Agent offline', result.ok ? 'The dashboard can reach valheim-agent over the Unix socket.' : result.message || 'Install or start the host agent.', result.ok ? 'success' : 'error')
    } catch (err) {
      setAgentTest({ ok: false, message: err instanceof ApiError ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const startTotp = async () => {
    setTotpBusy(true)
    try {
      const result = await api.startTotp()
      setTotpData(result)
      setTotpCode('')
    } catch (err) {
      notify('Could not start 2FA setup', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setTotpBusy(false)
    }
  }

  const enableTotp = async () => {
    if (!totpData) return
    setTotpBusy(true)
    try {
      await api.enableTotp(totpCode)
      setTotpEnabled(true)
      setTotpData(null)
      setTotpCode('')
      notify('Two-factor enabled', 'Future sign-ins will require your authenticator code.', 'success')
      onAuthRefresh()
    } catch (err) {
      notify('Could not enable 2FA', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setTotpBusy(false)
    }
  }

  const disableTotp = async () => {
    setTotpBusy(true)
    try {
      await api.disableTotp(disablePassword)
      setTotpEnabled(false)
      setDisableOpen(false)
      setDisablePassword('')
      notify('Two-factor disabled', 'Sign-in now uses your password only.', 'info')
      onAuthRefresh()
    } catch (err) {
      notify('Could not disable 2FA', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setTotpBusy(false)
    }
  }

  if (loading && !form) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-24 w-full" />
        <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-[360px]" /><Skeleton className="h-[360px]" /></div>
      </div>
    )
  }

  if (!form) {
    return <div className="glass p-6 text-sm text-mist/55">Could not load dashboard settings.</div>
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Configuration"
          title="Dashboard settings"
          description="Local preferences, the host agent connection, two-factor authentication and automation. Nothing leaves your LAN."
        />
        <button type="button" onClick={save} disabled={saving} className="btn-primary">
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save settings
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/75"><UserRound size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Dashboard identity</div>
              <div className="text-[10px] text-mist/40">Display and refresh preferences</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Display name" hint="Shown in the sidebar">
              <input className="input" value={form.serverName} onChange={(event) => update('serverName', event.target.value)} maxLength={80} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Timezone" hint="IANA name">
                <input className="input" value={form.timezone} onChange={(event) => update('timezone', event.target.value)} placeholder="UTC" />
              </Field>
              <Field label="Refresh interval" hint="Seconds">
                <input className="input" type="number" min={2} max={60} value={form.autoRefreshSeconds} onChange={(event) => update('autoRefreshSeconds', Number(event.target.value))} />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Update check" hint="Hours · 0 disables">
                <input className="input" type="number" min={0} max={168} value={form.updateCheckHours} onChange={(event) => update('updateCheckHours', Number(event.target.value))} />
              </Field>
              <Field label="Backup reminder" hint="Hours · 0 disables">
                <input className="input" type="number" min={0} max={720} value={form.backupReminderHours} onChange={(event) => update('backupReminderHours', Number(event.target.value))} />
              </Field>
            </div>
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-frost/15 bg-frost/[0.05] text-frost/75"><Clock size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Automation</div>
              <div className="text-[10px] text-mist/40">Scheduled restarts and backups</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Nightly restart" hint="Server local time · leave blank to disable">
              <input className="input" type="time" value={form.scheduledRestart || ''} onChange={(event) => update('scheduledRestart', event.target.value)} />
            </Field>
            <Field label="Scheduled backup" hint="Every N hours · 0 disables">
              <input className="input" type="number" min={0} max={168} value={form.scheduledBackupHours || 0} onChange={(event) => update('scheduledBackupHours', Number(event.target.value))} />
            </Field>
            <div className="rounded-xl border border-white/[0.055] bg-black/15 px-3 py-2.5 text-[10px] leading-relaxed text-mist/40">
              Scheduled actions run from the dashboard process. The host agent executes the actual lifecycle and backup commands. Audit entries are marked as <span className="font-mono text-mist/55">scheduler</span>.
            </div>
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/75"><Network size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Host agent</div>
              <div className="text-[10px] text-mist/40">Unix socket · bearer token</div>
            </div>
          </div>
          <div className="space-y-4">
            <Field label="Agent socket" hint="Mounted read-only">
              <input className="input font-mono text-xs opacity-70" value={form.agentSocket || '/run/valheim-agent/agent.sock'} readOnly />
            </Field>
            <div className="flex items-center justify-between rounded-xl border border-white/[0.055] bg-black/15 px-3 py-2.5">
              <div>
                <div className="text-xs text-mist/70">Agent token</div>
                <div className="mt-0.5 text-[10px] text-mist/35">{form.agentTokenSet ? 'Configured — rotate below if needed' : 'Not configured'}</div>
              </div>
              <span className={cn('chip', form.agentTokenSet ? 'chip-green' : 'chip-rune')}>
                {form.agentTokenSet ? <ShieldCheck size={11} /> : <KeyRound size={11} />}
                {form.agentTokenSet ? 'Set' : 'Missing'}
              </span>
            </div>
            <Field label="Rotate agent token" hint="Paste the token printed by install-agent.sh">
              <input className="input font-mono text-xs" type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="Leave blank to keep the current token" autoComplete="new-password" />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={testAgent} disabled={testing} className="btn-ghost px-3 py-2 text-xs">
                {testing ? <Loader2 size={13} className="animate-spin" /> : status ? <Wifi size={13} /> : <WifiOff size={13} />} Test connection
              </button>
              {agentTest && (
                <span className={cn('flex items-center gap-1.5 text-[10px]', agentTest.ok ? 'text-emerald-300/70' : 'text-[#e9a193]')}>
                  {agentTest.ok ? <CheckCircle2 size={12} /> : <WifiOff size={12} />} {agentTest.message}
                </span>
              )}
            </div>
          </div>
        </Card>

        <Card>
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-400/15 bg-emerald-400/[0.05] text-emerald-300/75"><ShieldCheck size={15} /></span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Security</div>
              <div className="text-[10px] text-mist/40">Two-factor authentication</div>
            </div>
          </div>
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.055] bg-black/15 px-3 py-3">
              <div className="flex items-start gap-2.5">
                <Smartphone size={16} className="mt-0.5 text-mist/45" />
                <div>
                  <div className="text-xs text-mist/75">Authenticator app</div>
                  <div className="mt-0.5 text-[10px] text-mist/35">TOTP · 30 second window</div>
                </div>
              </div>
              <span className={cn('chip', totpEnabled ? 'chip-green' : 'chip-muted')}>{totpEnabled ? 'Enabled' : 'Off'}</span>
            </div>
            {totpEnabled ? (
              <button type="button" onClick={() => setDisableOpen(true)} className="btn-ghost w-full text-xs">Disable two-factor</button>
            ) : (
              <button type="button" onClick={startTotp} disabled={totpBusy} className="btn-primary w-full text-xs">
                {totpBusy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} Set up two-factor
              </button>
            )}
            <div className="flex items-start gap-2 rounded-xl border border-white/[0.055] bg-black/15 px-3 py-2.5 text-[10px] leading-relaxed text-mist/40">
              <Terminal size={12} className="mt-0.5 shrink-0" />
              The dashboard is designed for LAN access. Do not port-forward it. Sessions are HTTP-only cookies and expire after seven days.
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_auto]">
        <Card className="p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.025] text-mist/50"><Terminal size={15} /></div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-mist/70">Valheim Command Center <span className="text-mist/35">v1.0.0</span></div>
              <div className="text-[10px] text-mist/35">Host agent + unprivileged dashboard · no Docker socket · no telemetry</div>
            </div>
            <span className="chip-muted"><ShieldCheck size={11} /> LAN only</span>
          </div>
        </Card>
        <button type="button" onClick={onLogout} className="btn-ghost h-full px-5">
          <LogOut size={15} /> Sign out
        </button>
      </div>

      <Modal
        open={Boolean(totpData)}
        onClose={() => setTotpData(null)}
        title="Set up two-factor authentication"
        description="Scan the URI with your authenticator, or enter the secret manually. Then confirm a 6-digit code."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setTotpData(null)} disabled={totpBusy}>Cancel</button>
            <button type="button" className="btn-primary" onClick={enableTotp} disabled={totpBusy || totpCode.length !== 6}>
              {totpBusy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Enable 2FA
            </button>
          </>
        }
      >
        {totpData && (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
              <div className="text-[10px] uppercase tracking-wider text-mist/35">Secret</div>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-xs text-[#e9e1d0]">{totpData.secret}</code>
                <CopyButton value={totpData.secret} label="Copy" />
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
              <div className="text-[10px] uppercase tracking-wider text-mist/35">otpauth URI</div>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-[10px] text-mist/50">{totpData.uri}</code>
                <CopyButton value={totpData.uri} label="Copy" />
              </div>
            </div>
            <Field label="Authenticator code" hint="6 digits">
              <input
                className="input text-center font-mono text-lg tracking-[0.35em]"
                value={totpCode}
                onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                placeholder="000000"
                autoFocus
              />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={disableOpen}
        onClose={() => setDisableOpen(false)}
        title="Disable two-factor authentication?"
        description="Confirm your dashboard password. Future sign-ins will use the password only."
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setDisableOpen(false)} disabled={totpBusy}>Cancel</button>
            <button type="button" className="btn-danger" onClick={disableTotp} disabled={totpBusy || !disablePassword}>
              {totpBusy ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Disable 2FA
            </button>
          </>
        }
      >
        <Field label="Dashboard password">
          <input className="input" type="password" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} autoFocus autoComplete="current-password" />
        </Field>
      </Modal>
    </div>
  )
}
