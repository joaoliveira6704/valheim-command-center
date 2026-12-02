import { useState } from 'react'
import { motion } from 'framer-motion'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Server,
  ShieldCheck,
  Terminal,
  UserRound,
  Wifi,
} from 'lucide-react'
import type { AuthState } from '../types'
import { api, ApiError } from '../lib/api'
import { cn } from '../lib/utils'
import { RuneLogo } from './ui'
import { Aurora } from './Shell'

function AuthBackdrop() {
  return (
    <>
      <Aurora />
      <div className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(217,181,107,0.07),transparent_55%)]" />
    </>
  )
}

function BrandPanel() {
  return (
    <div className="relative hidden min-h-screen w-[46%] flex-col justify-between overflow-hidden border-r border-white/[0.06] p-10 xl:flex">
      <div className="pointer-events-none absolute inset-0 bg-rune-grid bg-rune-grid opacity-30 [mask-image:radial-gradient(ellipse_at_35%_35%,black,transparent_72%)]" />
      <div className="relative flex items-center gap-3">
        <RuneLogo size={50} />
        <div>
          <div className="font-display text-lg font-semibold tracking-[0.12em] text-[#f2ead8]">VALHEIM</div>
          <div className="text-[9px] font-semibold uppercase tracking-[0.32em] text-rune/70">Command Center</div>
        </div>
      </div>
      <div className="relative max-w-md">
        <div className="mb-5 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.24em] text-rune/55">
          <span className="h-px w-8 bg-rune/30" /> The realm, at your hand
        </div>
        <h1 className="font-display text-4xl font-semibold leading-[1.12] tracking-tight text-[#f3ebd8] xl:text-5xl">
          Keep the fire burning.
        </h1>
        <p className="mt-5 text-sm leading-relaxed text-mist/50">
          Start and stop your Valheim server, watch every save, keep rolling backups, tune the world, and read the console — all from one quiet, local dashboard.
        </p>
        <div className="mt-8 grid grid-cols-2 gap-3">
          {[
            ['Lifecycle', 'Start, stop, restart'],
            ['World saves', 'Manual + scheduled'],
            ['Backups', 'Host-side archives'],
            ['Console', 'Live journal + RCON'],
          ].map(([title, text]) => (
            <div key={title} className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
              <div className="text-[11px] font-medium text-[#e9e1d0]">{title}</div>
              <div className="mt-0.5 text-[10px] text-mist/35">{text}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="relative flex items-center gap-4 text-[10px] text-mist/30">
        <span className="flex items-center gap-1.5"><Wifi size={11} /> LAN only</span>
        <span className="flex items-center gap-1.5"><ShieldCheck size={11} /> No cloud</span>
        <span className="flex items-center gap-1.5"><Server size={11} /> Bare-metal host</span>
      </div>
    </div>
  )
}

function AuthCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative z-10 flex min-h-screen flex-1 items-center justify-center px-4 py-10 sm:px-8">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }} className="w-full max-w-[420px]">
        <div className="mb-8 flex items-center gap-3 xl:hidden">
          <RuneLogo size={44} />
          <div>
            <div className="font-display text-base font-semibold tracking-[0.1em] text-[#f2ead8]">VALHEIM</div>
            <div className="text-[9px] font-semibold uppercase tracking-[0.3em] text-rune/70">Command Center</div>
          </div>
        </div>
        {children}
      </motion.div>
    </div>
  )
}

function PasswordMeter({ password }: { password: string }) {
  const score = [/.{10,}/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((regex) => regex.test(password)).length
  return (
    <div className="mt-2 flex gap-1.5">
      {[0, 1, 2, 3].map((index) => (
        <span key={index} className={cn('h-1 flex-1 rounded-full transition-colors', index < score ? (score >= 4 ? 'bg-emerald-400/70' : 'bg-rune/70') : 'bg-white/[0.07]')} />
      ))}
    </div>
  )
}

export function SetupScreen({ onAuthenticated }: { onAuthenticated: (state: AuthState) => void }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [agentToken, setAgentToken] = useState('')
  const [serverName, setServerName] = useState('Valheim')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setWarning(null)
    if (password.length < 10) {
      setError('Choose a password with at least 10 characters.')
      return
    }
    if (password !== confirm) {
      setError('The passwords do not match.')
      return
    }
    if (agentToken.trim().length < 8) {
      setError('Paste the agent token printed by install-agent.sh.')
      return
    }
    setBusy(true)
    try {
      const result = await api.setup({ username, password, agentToken: agentToken.trim(), serverName })
      const maybeWarning = (result as AuthState & { warning?: string }).warning
      if (maybeWarning) setWarning(maybeWarning)
      onAuthenticated(result)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen bg-void">
      <AuthBackdrop />
      <BrandPanel />
      <AuthCard>
        <div className="mb-7">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-rune/20 bg-rune/[0.06] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-rune/75">
            <KeyRound size={11} /> First run
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight text-[#f3ebd8]">Raise the banner.</h2>
          <p className="mt-2 text-sm leading-relaxed text-mist/50">Create the local administrator account and connect the host agent. This dashboard never leaves your LAN.</p>
        </div>

        <form onSubmit={submit} className="glass-strong space-y-4 p-5 sm:p-6">
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-mist/75">Administrator name</span>
            <div className="relative">
              <UserRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
              <input className="input pl-9" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
            </div>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-mist/75">Password</span>
              <div className="relative">
                <Lock size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
                <input
                  className="input pl-9 pr-9"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  placeholder="At least 10 characters"
                />
                <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mist/35 hover:text-mist/70" aria-label="Toggle password visibility">
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <PasswordMeter password={password} />
            </label>
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-mist/75">Confirm</span>
              <div className="relative">
                <Lock size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
                <input className="input pl-9" type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" placeholder="Repeat password" />
              </div>
            </label>
          </div>

          <label className="block">
            <span className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-mist/75">
              <span>Host agent token</span>
              <span className="text-[10px] text-mist/35">from install-agent.sh</span>
            </span>
            <div className="relative">
              <Terminal size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
              <input className="input pl-9 font-mono text-xs" type="password" value={agentToken} onChange={(event) => setAgentToken(event.target.value)} placeholder="64-character hex token" autoComplete="off" />
            </div>
          </label>

          <label className="block">
            <span className="mb-2 block text-xs font-medium text-mist/75">Display name <span className="text-mist/35">(optional)</span></span>
            <input className="input" value={serverName} onChange={(event) => setServerName(event.target.value)} maxLength={80} />
          </label>

          <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3 text-[10px] leading-relaxed text-mist/40">
            <div className="mb-1.5 flex items-center gap-1.5 text-mist/55"><Server size={11} /> Need a token?</div>
            Run <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[10px] text-rune/80">sudo bash /path/to/kit/deploy/install-agent.sh</code> on the host. It prints the token once and installs the agent as a hardened systemd service.
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-blood/20 bg-blood/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-[#e9a193]">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}
          {warning && (
            <div className="flex items-start gap-2 rounded-xl border border-rune/20 bg-rune/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-rune/75">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {warning}
            </div>
          )}

          <button type="submit" disabled={busy} className="btn-primary w-full py-3">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
            Enter the command center
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center gap-4 text-[10px] text-mist/30">
          <span className="flex items-center gap-1.5"><CheckCircle2 size={11} /> Password + optional TOTP</span>
          <span className="flex items-center gap-1.5"><ShieldCheck size={11} /> Local only</span>
        </div>
      </AuthCard>
    </div>
  )
}

export function LoginScreen({ onAuthenticated, mock }: { onAuthenticated: (state: AuthState) => void; mock?: boolean }) {
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [needsTotp, setNeedsTotp] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const result = await api.login(username, password, totp || undefined)
      onAuthenticated(result)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'totp_required') {
        setNeedsTotp(true)
        setError('Enter the 6-digit code from your authenticator app.')
      } else {
        setError(err instanceof ApiError ? err.message : String(err))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative flex min-h-screen bg-void">
      <AuthBackdrop />
      <BrandPanel />
      <AuthCard>
        <div className="mb-7">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-mist/55">
            <Lock size={11} /> Sign in
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-tight text-[#f3ebd8]">Enter the mead hall.</h2>
          <p className="mt-2 text-sm leading-relaxed text-mist/50">The dashboard is awake. Sign in to check on the realm.</p>
          {mock && <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-rune/20 bg-rune/[0.06] px-2.5 py-1 text-[10px] text-rune/70"><Eye size={10} /> Preview mode</div>}
        </div>

        <form onSubmit={submit} className="glass-strong space-y-4 p-5 sm:p-6">
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-mist/75">Administrator</span>
            <div className="relative">
              <UserRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
              <input className="input pl-9" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoFocus />
            </div>
          </label>
          <label className="block">
            <span className="mb-2 block text-xs font-medium text-mist/75">Password</span>
            <div className="relative">
              <Lock size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist/35" />
              <input
                className="input pl-9 pr-9"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
              />
              <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mist/35 hover:text-mist/70" aria-label="Toggle password visibility">
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>
          <label className="block">
            <span className="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-mist/75">
              <span>Authenticator code</span>
              <span className="text-[10px] text-mist/35">{needsTotp ? 'required' : 'if enabled'}</span>
            </span>
            <input
              className="input text-center font-mono text-lg tracking-[0.35em]"
              value={totp}
              onChange={(event) => setTotp(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              placeholder="000000"
              autoComplete="one-time-code"
            />
          </label>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-blood/20 bg-blood/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-[#e9a193]">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}

          <button type="submit" disabled={busy} className="btn-primary w-full py-3">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />} Unlock the command center
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center gap-4 text-[10px] text-mist/30">
          <span className="flex items-center gap-1.5"><ShieldCheck size={11} /> HttpOnly session</span>
          <span className="flex items-center gap-1.5"><Wifi size={11} /> LAN only</span>
        </div>
      </AuthCard>
    </div>
  )
}
