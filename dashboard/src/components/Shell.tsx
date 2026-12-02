import { motion } from 'framer-motion'
import {
  Archive,
  Globe2,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  RefreshCw,
  Save,
  ScrollText,
  Settings2,
  ShieldCheck,
  Terminal,
  Users,
  X,
} from 'lucide-react'
import type { AuthUser, NavKey, Status } from '../types'
import { cn, formatDuration } from '../lib/utils'
import { Avatar, IconButton, RuneLogo, StatusDot, StatusPill } from './ui'

export const NAV_ITEMS: { key: NavKey; label: string; icon: typeof LayoutDashboard; hint?: string }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'console', label: 'Console', icon: Terminal },
  { key: 'players', label: 'Players', icon: Users },
  { key: 'map', label: 'Map', icon: MapIcon },
  { key: 'world', label: 'World & settings', icon: Globe2 },
  { key: 'backups', label: 'Backups', icon: Archive },
  { key: 'updates', label: 'Updates', icon: RefreshCw },
  { key: 'audit', label: 'Audit log', icon: ScrollText },
  { key: 'settings', label: 'Settings', icon: Settings2 },
]

const PAGE_TITLES: Record<NavKey, { title: string; subtitle: string }> = {
  overview: { title: 'Overview', subtitle: 'The pulse of your realm' },
  console: { title: 'Console', subtitle: 'Live server output and RCON' },
  players: { title: 'Players', subtitle: 'Who is in the realm' },
  map: { title: 'Map', subtitle: 'Coordinates and terrain of the realm' },
  world: { title: 'World & settings', subtitle: 'Shape the rules of your world' },
  backups: { title: 'Backups', subtitle: 'Snapshots of your realm' },
  updates: { title: 'Updates', subtitle: 'Keep the server current' },
  audit: { title: 'Audit log', subtitle: 'Every action, accounted for' },
  settings: { title: 'Settings', subtitle: 'Dashboard and agent configuration' },
}

export function Aurora() {
  return (
    <>
      <div className="noise-overlay" />
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          className="aurora-blob animate-aurora-slow -left-[15%] -top-[18%] h-[55vw] w-[55vw] bg-emerald-900/25"
          style={{ animationDelay: '-4s' }}
        />
        <div className="aurora-blob animate-aurora-slower right-[-10%] top-[2%] h-[42vw] w-[42vw] bg-amber-900/15" />
        <div className="aurora-blob animate-aurora-slow bottom-[-28%] left-[24%] h-[48vw] w-[48vw] bg-teal-950/30" />
        <div className="absolute inset-0 bg-rune-grid bg-rune-grid opacity-[0.55] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_75%)]" />
      </div>
    </>
  )
}

function SidebarContent({
  nav,
  onNavigate,
  serverName,
  status,
  agentOnline,
  onLogout,
  user,
}: {
  nav: NavKey
  onNavigate: (key: NavKey) => void
  serverName: string
  status?: Status
  agentOnline: boolean
  onLogout: () => void
  user: AuthUser
}) {
  const state = status?.service.state || 'unknown'
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pb-7 pt-6">
        <div className="relative">
          <RuneLogo size={44} />
          <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-rune shadow-[0_0_10px_rgba(217,181,107,0.9)]" />
        </div>
        <div className="min-w-0">
          <div className="font-display text-[15px] font-semibold tracking-[0.08em] text-[#f2ead8]">VALHEIM</div>
          <div className="text-[9px] font-semibold uppercase tracking-[0.28em] text-rune/70">Command Center</div>
        </div>
      </div>

      <div className="mx-4 mb-6 rounded-2xl border border-white/[0.065] bg-black/15 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-[#ece4d2]">{serverName || status?.config.serverName || 'Valheim'}</div>
            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-mist/45">
              <StatusDot state={state} />
              {state === 'running' ? `${formatDuration(status?.service.uptimeSeconds)} uptime` : 'Server offline'}
            </div>
          </div>
          <div className="rounded-lg border border-rune/15 bg-rune/[0.05] px-2 py-1 text-center">
            <div className="font-display text-base leading-none text-gold">{status?.players.filter((p) => p.online).length ?? 0}</div>
            <div className="mt-1 text-[8px] uppercase tracking-wider text-mist/40">online</div>
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        <div className="label px-3 pb-2 pt-1">Realm</div>
        {NAV_ITEMS.slice(0, 6).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(item.key)}
            className={cn('nav-item group w-full', nav === item.key && 'nav-item-active')}
          >
            <item.icon size={17} className={cn('transition-colors', nav === item.key ? 'text-rune' : 'text-mist/40 group-hover:text-mist/70')} />
            <span>{item.label}</span>
            {item.key === 'players' && (status?.players.filter((p) => p.online).length ?? 0) > 0 && (
              <span className="ml-auto rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                {status?.players.filter((p) => p.online).length}
              </span>
            )}
          </button>
        ))}
        <div className="label px-3 pb-2 pt-5">Operations</div>
        {NAV_ITEMS.slice(6).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onNavigate(item.key)}
            className={cn('nav-item group w-full', nav === item.key && 'nav-item-active')}
          >
            <item.icon size={17} className={cn('transition-colors', nav === item.key ? 'text-rune' : 'text-mist/40 group-hover:text-mist/70')} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="border-t border-white/[0.06] p-3">
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-white/[0.055] bg-white/[0.02] px-3 py-2.5">
          <ShieldCheck size={14} className={agentOnline ? 'text-emerald-300/80' : 'text-rune/70'} />
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-medium text-mist/70">Host agent</div>
            <div className={cn('truncate text-[9px]', agentOnline ? 'text-emerald-300/65' : 'text-rune/60')}>
              {agentOnline ? 'Connected over Unix socket' : 'Offline · install required'}
            </div>
          </div>
          <span className={cn('h-1.5 w-1.5 rounded-full', agentOnline ? 'bg-emerald-400' : 'bg-rune/60')} />
        </div>
        <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
          <Avatar name={user.username} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-medium text-[#e9e1d0]">{user.username}</div>
            <div className="text-[9px] text-mist/40">{user.totpEnabled ? '2FA enabled' : 'LAN administrator'}</div>
          </div>
          <button type="button" onClick={onLogout} className="btn-icon h-8 w-8" aria-label="Sign out" title="Sign out">
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

export function Shell({
  nav,
  onNavigate,
  status,
  statusError,
  agentOnline,
  user,
  onLogout,
  onSave,
  onRestart,
  saving,
  restarting,
  mobileOpen,
  setMobileOpen,
  children,
}: {
  nav: NavKey
  onNavigate: (key: NavKey) => void
  status?: Status
  statusError?: string
  agentOnline: boolean
  user: AuthUser
  onLogout: () => void
  onSave: () => void
  onRestart: () => void
  saving: boolean
  restarting: boolean
  mobileOpen: boolean
  setMobileOpen: (open: boolean) => void
  children: React.ReactNode
}) {
  const page = PAGE_TITLES[nav]
  const state = status?.service.state || 'unknown'
  return (
    <div className="relative z-10 min-h-screen">
      <Aurora />

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[270px] border-r border-white/[0.06] bg-[#070c0a]/75 backdrop-blur-2xl lg:block">
        <SidebarContent
          nav={nav}
          onNavigate={onNavigate}
          serverName={status?.config.serverName || ''}
          status={status}
          agentOnline={agentOnline}
          onLogout={onLogout}
          user={user}
        />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <motion.aside
            initial={{ x: -290 }}
            animate={{ x: 0 }}
            exit={{ x: -290 }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="relative h-full w-[280px] border-r border-white/[0.08] bg-[#080d0b]/95 backdrop-blur-2xl"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 z-10 btn-icon h-8 w-8"
              aria-label="Close navigation"
            >
              <X size={15} />
            </button>
            <SidebarContent
              nav={nav}
              onNavigate={(key) => {
                onNavigate(key)
                setMobileOpen(false)
              }}
              serverName={status?.config.serverName || ''}
              status={status}
              agentOnline={agentOnline}
              onLogout={onLogout}
              user={user}
            />
          </motion.aside>
        </div>
      )}

      <div className="lg:pl-[270px]">
        <header className="sticky top-0 z-20 border-b border-white/[0.055] bg-[#060a08]/72 backdrop-blur-2xl">
          <div className="mx-auto flex max-w-[1500px] items-center gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="btn-icon lg:hidden"
              aria-label="Open navigation"
            >
              <Menu size={17} />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-mist/35">
                <span>Valheim</span>
                <span className="text-rune/35">/</span>
                <span className="text-rune/65">{page.title}</span>
              </div>
              <div className="mt-0.5 truncate text-sm text-mist/55">{page.subtitle}</div>
            </div>

            <div className="hidden items-center gap-2 sm:flex">
              {!agentOnline && (
                <span className="chip-rune hidden md:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-rune" />
                  Agent offline
                </span>
              )}
              <StatusPill state={state} />
              <div className="mx-1 h-6 w-px bg-white/[0.07]" />
              <button type="button" onClick={onSave} disabled={saving || state !== 'running'} className="btn-ghost px-3 py-2">
                <Save size={14} className={saving ? 'animate-pulse' : ''} />
                <span className="hidden xl:inline">Save now</span>
              </button>
              <button type="button" onClick={onRestart} disabled={restarting || state === 'stopped'} className="btn-primary px-3 py-2">
                <RefreshCw size={14} className={restarting ? 'animate-spin' : ''} />
                <span className="hidden xl:inline">Restart</span>
              </button>
            </div>
            <div className="flex items-center gap-2 sm:hidden">
              <StatusPill state={state} className="px-2.5 py-1 text-[10px]" />
              <IconButton label="Save now" onClick={onSave} disabled={saving || state !== 'running'}>
                <Save size={15} />
              </IconButton>
            </div>
          </div>
          {!agentOnline && statusError && (
            <div className="border-t border-rune/10 bg-rune/[0.035] px-4 py-2 text-center text-[11px] text-rune/70 sm:px-6">
              {statusError}
            </div>
          )}
        </header>

        <main className="mx-auto max-w-[1500px] px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-8">{children}</main>
      </div>
    </div>
  )
}
