import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ChevronRight,
  Circle,
  Download,
  Loader2,
  Search,
  Send,
  Terminal as TerminalIcon,
  Trash2,
  WifiOff,
} from 'lucide-react'
import type { LogEntry, Status } from '../types'
import { api, ApiError, streamLogs } from '../lib/api'
import { cn, formatTime } from '../lib/utils'
import { Card, EmptyState } from './ui'

const levelStyles: Record<string, { text: string; dot: string; label: string }> = {
  error: { text: 'text-[#e8a294]', dot: 'bg-blood', label: 'ERR' },
  warn: { text: 'text-[#e7c17e]', dot: 'bg-rune', label: 'WRN' },
  info: { text: 'text-mist/75', dot: 'bg-frost/60', label: 'INF' },
  debug: { text: 'text-mist/35', dot: 'bg-mist/30', label: 'DBG' },
}

function lineKey(entry: LogEntry) {
  return `${entry.ts}|${entry.level || 'info'}|${entry.message}`
}

export function Console({
  status,
  notify,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)
  const [filter, setFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all')
  const [search, setSearch] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const [command, setCommand] = useState('')
  const [commandBusy, setCommandBusy] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [historyIndex, setHistoryIndex] = useState(-1)
  const scrollRef = useRef<HTMLDivElement>(null)
  const seenRef = useRef<Set<string>>(new Set())

  const append = (entry: LogEntry) => {
    const key = lineKey(entry)
    if (seenRef.current.has(key)) return
    seenRef.current.add(key)
    setEntries((items) => [...items.slice(-1800), entry])
  }

  useEffect(() => {
    let alive = true
    setLoading(true)
    api
      .logs(300)
      .then((result) => {
        if (!alive) return
        const next = result.entries || []
        seenRef.current = new Set(next.map(lineKey))
        setEntries(next)
        setLoadError(null)
      })
      .catch((err) => {
        if (!alive) return
        setLoadError(err instanceof Error ? err.message : 'Could not load logs')
      })
      .finally(() => alive && setLoading(false))
    const stop = streamLogs(
      (entry) => {
        if (!alive) return
        append(entry)
        setConnected(true)
      },
      (state) => alive && setConnected(state),
    )
    return () => {
      alive = false
      stop()
    }
  }, [])

  useEffect(() => {
    if (!autoScroll) return
    const node = scrollRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [entries, autoScroll])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return entries.filter((entry) => {
      if (filter !== 'all' && (entry.level || 'info') !== filter) return false
      if (needle && !entry.message.toLowerCase().includes(needle)) return false
      return true
    })
  }, [entries, filter, search])

  const counts = useMemo(() => {
    const result = { info: 0, warn: 0, error: 0, debug: 0 }
    for (const entry of entries) {
      const level = (entry.level || 'info') as keyof typeof result
      if (level in result) result[level] += 1
    }
    return result
  }, [entries])

  const submitCommand = async () => {
    const value = command.trim()
    if (!value || commandBusy) return
    setCommandBusy(true)
    setHistory((items) => [value, ...items.filter((item) => item !== value)].slice(0, 30))
    setHistoryIndex(-1)
    try {
      const result = await api.rcon(value)
      append({
        ts: new Date().toISOString(),
        level: 'info',
        source: 'rcon',
        message: `> ${value}\n${result.output || '(no output)'}`,
      })
      setCommand('')
    } catch (err) {
      notify('RCON command failed', err instanceof ApiError ? err.message : String(err), 'error')
    } finally {
      setCommandBusy(false)
    }
  }

  const downloadLogs = () => {
    const text = filtered
      .map((entry) => `${formatTime(entry.ts)} [${(entry.level || 'info').toUpperCase()}] ${entry.message}`)
      .join('\n')
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `valheim-console-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`
    link.click()
    URL.revokeObjectURL(url)
  }

  const rconReady = Boolean(status?.rcon.connected)

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-rune/15 bg-rune/[0.05] text-rune/80">
              <TerminalIcon size={15} />
            </span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">Live server output</div>
              <div className="flex items-center gap-1.5 text-[10px] text-mist/40">
                <span className={cn('h-1.5 w-1.5 rounded-full', connected ? 'bg-emerald-400' : 'bg-rune/60')} />
                {connected ? 'journalctl stream connected' : 'stream reconnecting…'}
              </div>
            </div>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mist/35" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Filter logs…"
                className="input h-8 w-36 py-1.5 pl-8 text-xs sm:w-48"
              />
            </div>
            <div className="flex items-center rounded-lg border border-white/[0.07] bg-black/15 p-0.5">
              {(['all', 'info', 'warn', 'error'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setFilter(level)}
                  className={cn(
                    'rounded-md px-2 py-1 text-[10px] font-medium capitalize transition',
                    filter === level ? 'bg-white/[0.08] text-[#eee6d3]' : 'text-mist/40 hover:text-mist/70',
                  )}
                >
                  {level}
                  {level !== 'all' && counts[level] > 0 && <span className="ml-1 opacity-50">{counts[level]}</span>}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setAutoScroll((value) => !value)} className={cn('btn-ghost h-8 px-2.5 py-1.5 text-[10px]', autoScroll && 'border-rune/25 text-gold')}>
              <ArrowDownToLine size={12} /> {autoScroll ? 'Follow' : 'Paused'}
            </button>
            <button type="button" onClick={downloadLogs} className="btn-icon h-8 w-8" aria-label="Download logs" title="Download logs">
              <Download size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setEntries([])
                seenRef.current.clear()
              }}
              className="btn-icon h-8 w-8"
              aria-label="Clear console"
              title="Clear console"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        <div className="relative bg-[#040706]/85">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(147,189,180,0.045),transparent_60%)]" />
          <div ref={scrollRef} className="terminal-glow relative h-[calc(100vh-330px)] min-h-[420px] overflow-y-auto px-4 py-4 sm:px-5">
            {loading && !entries.length ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-mist/40">
                <Loader2 size={14} className="animate-spin" /> Reading the runes…
              </div>
            ) : loadError && !entries.length ? (
              <EmptyState
                icon={<WifiOff size={20} />}
                title="The console is quiet"
                description={loadError}
                className="mx-auto max-w-md border-white/[0.06] bg-white/[0.015]"
              />
            ) : filtered.length ? (
              <div className="space-y-1">
                {filtered.map((entry, index) => {
                  const level = (entry.level || 'info') as keyof typeof levelStyles
                  const style = levelStyles[level] || levelStyles.info
                  return (
                    <div key={`${entry.ts}-${index}-${entry.message.slice(0, 24)}`} className="log-line group flex gap-3 hover:bg-white/[0.018]">
                      <span className="w-[62px] shrink-0 select-none text-[10px] text-mist/25">{formatTime(entry.ts).slice(0, 8)}</span>
                      <span className={cn('w-[30px] shrink-0 select-none text-[9px] font-semibold tracking-wider', style.text)}>
                        <span className={cn('mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle', style.dot)} />
                        {style.label}
                      </span>
                      <span className={cn('min-w-0 whitespace-pre-wrap break-words', style.text)}>{entry.message}</span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <TerminalIcon size={26} className="mb-3 text-mist/20" />
                <div className="text-xs text-mist/40">No log lines match this filter.</div>
                <button type="button" onClick={() => { setFilter('all'); setSearch('') }} className="mt-3 text-[11px] text-rune/65 hover:text-gold">
                  Clear filters
                </button>
              </div>
            )}
          </div>

          <div className="relative border-t border-white/[0.06] bg-black/25 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 focus-within:border-rune/30">
              <ChevronRight size={14} className="shrink-0 text-rune/60" />
              <input
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submitCommand()
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    if (history.length) {
                      const next = Math.min(history.length - 1, historyIndex + 1)
                      setHistoryIndex(next)
                      setCommand(history[next])
                    }
                  } else if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    const next = historyIndex - 1
                    setHistoryIndex(next)
                    setCommand(next >= 0 ? history[next] : '')
                  }
                }}
                placeholder={rconReady ? 'RCON command — try “players”, “save”, “say Welcome”…' : 'RCON is offline — install the server plugin to send commands'}
                disabled={!rconReady || commandBusy}
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[#e8e2d2] placeholder:text-mist/30 focus:outline-none disabled:cursor-not-allowed"
              />
              <button
                type="button"
                onClick={submitCommand}
                disabled={!rconReady || !command.trim() || commandBusy}
                className="btn-icon h-7 w-7 border-rune/20 bg-rune/[0.06] text-rune/80 disabled:opacity-30"
                aria-label="Send RCON command"
              >
                {commandBusy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-mist/30">
              <span className="flex items-center gap-1"><Circle size={6} className="fill-current" /> RCON {rconReady ? 'connected' : 'offline'} · 127.0.0.1:{status?.config.rconPort || 2460}</span>
              <span>Server-side only — players never install mods.</span>
              <span className="ml-auto hidden sm:inline">↑ / ↓ history · Enter to send</span>
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}
