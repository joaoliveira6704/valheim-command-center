import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatBytes(bytes?: number, digits = 1): string {
  if (!bytes || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : digits)} ${units[i]}`
}

export function formatDuration(seconds?: number): string {
  if (!seconds || seconds < 0) return '—'
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`
  if (m > 0) {
    const s = Math.floor(seconds % 60)
    return s > 0 ? `${m}m ${s}s` : `${m}m`
  }
  return `${Math.floor(seconds)}s`
}

export function formatRelative(iso?: string): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '—'
  const diff = Math.round((Date.now() - then) / 1000)
  const abs = Math.abs(diff)
  if (abs < 45) return diff >= 0 ? 'just now' : 'in a moment'
  if (abs < 3600) return diff >= 0 ? `${Math.round(abs / 60)}m ago` : `in ${Math.round(abs / 60)}m`
  if (abs < 86400) return diff >= 0 ? `${Math.round(abs / 3600)}h ago` : `in ${Math.round(abs / 3600)}h`
  return diff >= 0 ? `${Math.round(abs / 86400)}d ago` : `in ${Math.round(abs / 86400)}d`
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatTime(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function formatNumber(n?: number, digits = 0): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '—'
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

export function initials(name: string): string {
  return name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

export function pct(value?: number): string {
  if (value === undefined || Number.isNaN(value)) return '—'
  return `${Math.round(value)}%`
}

export function timeUntil(iso?: string): string {
  if (!iso) return '—'
  const diff = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
  if (Number.isNaN(diff)) return '—'
  if (diff <= 0) return 'due'
  return formatDuration(diff)
}
