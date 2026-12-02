import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import type { AuthState, NavKey } from './types'
import { api, ApiError } from './lib/api'
import { useAsync, useHashRoute, useToasts } from './lib/hooks'
import { Overview } from './components/Overview'
import { Console } from './components/Console'
import { Players } from './components/Players'
import { Map } from './components/Map'
import { World } from './components/World'
import { Backups } from './components/Backups'
import { Updates } from './components/Updates'
import { Audit } from './components/Audit'
import { Settings } from './components/Settings'
import { LoginScreen, SetupScreen } from './components/Auth'
import { Aurora, NAV_ITEMS, Shell } from './components/Shell'
import { ConfirmDialog, RuneLogo, ToastStack } from './components/ui'

const NAV_KEYS = NAV_ITEMS.map((item) => item.key)

const actionCopy: Record<string, { title: string; description: string; confirmLabel: string; tone: 'primary' | 'danger' }> = {
  restart: {
    title: 'Restart the realm?',
    description: 'Players currently online will be disconnected while the server restarts. The world is saved and the dashboard reconnects automatically.',
    confirmLabel: 'Restart server',
    tone: 'primary',
  },
  stop: {
    title: 'Stop the server?',
    description: 'The realm will go offline. Players will be disconnected and the world will be saved on shutdown.',
    confirmLabel: 'Stop server',
    tone: 'danger',
  },
  update: {
    title: 'Apply the server update?',
    description: 'The server will stop, create a pre-update backup, run SteamCMD, and restart. Players online will be disconnected.',
    confirmLabel: 'Back up & update',
    tone: 'primary',
  },
}

function Splash() {
  return (
    <div className="relative flex min-h-screen items-center justify-center bg-void">
      <Aurora />
      <div className="relative z-10 flex flex-col items-center gap-4">
        <div className="animate-float"><RuneLogo size={68} /></div>
        <div className="font-display text-sm uppercase tracking-[0.3em] text-rune/60">Reading the runes</div>
        <div className="flex gap-1">
          {[0, 1, 2].map((index) => (
            <span key={index} className="h-1 w-1 animate-pulse rounded-full bg-rune/60" style={{ animationDelay: `${index * 180}ms` }} />
          ))}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState<string | null>(null)
  const [nav, navigate] = useHashRoute<NavKey>('overview', NAV_KEYS)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [busyAction, setBusyAction] = useState<string | undefined>()
  const [confirm, setConfirm] = useState<{ action: string } | null>(null)
  const { toasts, notify, dismiss } = useToasts()

  const refreshAuth = async () => {
    try {
      const result = await api.authState()
      setAuth(result)
      setAuthError(null)
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : String(err))
    }
  }

  useEffect(() => {
    let alive = true
    api
      .authState()
      .then((result) => alive && setAuth(result))
      .catch((err) => alive && setAuthError(err instanceof Error ? err.message : String(err)))
      .finally(() => alive && setAuthLoading(false))
    return () => {
      alive = false
    }
  }, [])

  const authenticated = Boolean(auth?.authenticated)

  const settingsResource = useAsync(() => api.settings(), [authenticated], {
    enabled: authenticated,
  })
  const interval = Math.max(2, settingsResource.data?.settings.autoRefreshSeconds || 5) * 1000

  const statusResource = useAsync(() => api.status(), [authenticated, interval], {
    interval,
    enabled: authenticated,
  })
  const metricsResource = useAsync(() => api.metrics(), [authenticated], {
    interval: 5000,
    enabled: authenticated,
  })
  const auditResource = useAsync(() => api.audit(8), [authenticated], {
    interval: 30000,
    enabled: authenticated,
  })

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
    document.title = `Valheim Command Center · ${nav.charAt(0).toUpperCase()}${nav.slice(1)}`
  }, [nav])

  useEffect(() => {
    if (!authenticated) {
      setBusyAction(undefined)
      setConfirm(null)
    }
  }, [authenticated])

  if (authLoading) return <Splash />

  if (authError && !auth) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-void p-4">
        <Aurora />
        <div className="glass-strong relative z-10 w-full max-w-md p-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-blood/20 bg-blood/[0.06] text-[#e9a193]">
            <AlertTriangle size={22} />
          </div>
          <h1 className="font-display text-2xl text-[#f1e9d7]">The dashboard is unreachable</h1>
          <p className="mt-2 text-sm leading-relaxed text-mist/50">{authError}</p>
          <button type="button" onClick={() => { setAuthLoading(true); refreshAuth().finally(() => setAuthLoading(false)) }} className="btn-primary mt-5">
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      </div>
    )
  }

  if (!auth) return <Splash />

  if (auth.setupRequired) {
    return <SetupScreen onAuthenticated={(result) => { setAuth(result); navigate('overview') }} />
  }

  if (!auth.authenticated || !auth.user) {
    return <LoginScreen onAuthenticated={(result) => { setAuth(result); navigate('overview') }} mock={auth.mock} />
  }

  const status = statusResource.data
  const statusError = statusResource.error
    ? statusResource.error instanceof ApiError
      ? statusResource.error.message
      : statusResource.error.message
    : undefined
  const agentOnline = Boolean(status) && !statusError

  const refreshAll = () => {
    statusResource.refresh()
    metricsResource.refresh()
    auditResource.refresh()
    settingsResource.refresh()
  }

  const executeAction = async (action: string) => {
    setBusyAction(action)
    try {
      let result: { ok: boolean; message?: string } = { ok: true }
      if (action === 'update') result = await api.applyUpdate()
      else result = await api.action(action)
      const messages: Record<string, string> = {
        start: 'The realm is waking up.',
        stop: 'The realm has gone quiet.',
        restart: 'The realm is restarting.',
        save: 'A world save was requested.',
        update: 'The server update finished.',
      }
      notify(
        action === 'update' ? 'Update complete' : 'Action complete',
        result?.message || messages[action] || 'Done.',
        'success',
      )
      statusResource.refresh()
      metricsResource.refresh()
      setTimeout(() => statusResource.refresh(), 2500)
    } catch (err) {
      notify('Action failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setBusyAction(undefined)
    }
  }

  const handleBackup = async (note?: string) => {
    setBusyAction('backup')
    try {
      const result = await api.createBackup(note)
      notify('Backup created', result.backup.name, 'success')
      statusResource.refresh()
      auditResource.refresh()
    } catch (err) {
      notify('Backup failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setBusyAction(undefined)
    }
  }

  const handleAction = (action: string) => {
    if (action === 'save') {
      void executeAction('save')
      return
    }
    if (action === 'backup') {
      void handleBackup()
      return
    }
    if (action === 'check-update') {
      setBusyAction('check-update')
      api
        .checkUpdates()
        .then((result) => {
          notify(
            result.update.updateAvailable ? 'Update available' : 'Server is current',
            result.update.updateAvailable ? `Build ${result.update.latestBuild} is available.` : `Build ${result.update.currentBuild || 'current'} is the latest public build.`,
            result.update.updateAvailable ? 'info' : 'success',
          )
          statusResource.refresh()
        })
        .catch((err) => notify('Update check failed', err instanceof ApiError ? err.message : String(err), 'error'))
        .finally(() => setBusyAction(undefined))
      return
    }
    if (action === 'start') {
      void executeAction('start')
      return
    }
    if (actionCopy[action]) {
      setConfirm({ action })
      return
    }
    void executeAction(action)
  }

  const handleLogout = async () => {
    try {
      await api.logout()
    } catch {
      // Clear the local session even if the request fails.
    }
    setAuth((current) => ({ setupRequired: false, authenticated: false, user: undefined, mock: current?.mock }))
    setAuthLoading(false)
  }

  const confirmCopy = confirm ? actionCopy[confirm.action] : undefined

  return (
    <>
      <Shell
        nav={nav}
        onNavigate={(key) => {
          navigate(key)
          setMobileOpen(false)
        }}
        status={status}
        statusError={statusError}
        agentOnline={agentOnline}
        user={auth.user}
        onLogout={handleLogout}
        onSave={() => handleAction('save')}
        onRestart={() => handleAction('restart')}
        saving={busyAction === 'save'}
        restarting={busyAction === 'restart'}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      >
        {nav === 'overview' && (
          <Overview
            status={status}
            metrics={metricsResource.data}
            audit={auditResource.data?.entries || []}
            loading={statusResource.loading}
            error={statusError}
            onNavigate={navigate}
            onAction={handleAction}
            onBackup={() => handleBackup()}
            busy={busyAction}
          />
        )}
        {nav === 'console' && <Console status={status} notify={notify} />}
        {nav === 'players' && <Players status={status} notify={notify} />}
        {nav === 'map' && <Map status={status} notify={notify} />}
        {nav === 'world' && <World status={status} notify={notify} onRefresh={refreshAll} />}
        {nav === 'backups' && <Backups status={status} notify={notify} onRefresh={refreshAll} />}
        {nav === 'updates' && <Updates status={status} notify={notify} onRefresh={refreshAll} />}
        {nav === 'audit' && <Audit />}
        {nav === 'settings' && (
          <Settings
            user={auth.user}
            status={status}
            notify={notify}
            onLogout={handleLogout}
            onAuthRefresh={refreshAuth}
            onSettingsChanged={refreshAll}
          />
        )}
      </Shell>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return
          const action = confirm.action
          setConfirm(null)
          void executeAction(action)
        }}
        busy={Boolean(confirm && busyAction === confirm.action)}
        title={confirmCopy?.title || 'Confirm action'}
        description={confirmCopy?.description}
        confirmLabel={confirmCopy?.confirmLabel || 'Confirm'}
        tone={confirmCopy?.tone || 'primary'}
      />

      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </>
  )
}
