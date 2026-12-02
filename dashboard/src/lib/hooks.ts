import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import type { Toast } from '../types'
import { ApiError } from './api'

// crypto.randomUUID() is only exposed in secure contexts. The dashboard is
// intentionally served over plain HTTP on the LAN, so browsers hide it there.
function makeId(): string {
  const webCrypto = globalThis.crypto
  if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID()
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const bytes = webCrypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

export function useAsync<T>(
  fn: () => Promise<T>,
  deps: DependencyList = [],
  options: { interval?: number; enabled?: boolean; keepData?: boolean } = {},
) {
  const { interval, enabled = true, keepData = true } = options
  const fnRef = useRef(fn)
  fnRef.current = fn
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<ApiError | Error | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [refreshing, setRefreshing] = useState(false)
  const aliveRef = useRef(true)

  const load = useCallback(async (background = false) => {
    if (!enabled) return
    if (background) setRefreshing(true)
    else setLoading(true)
    try {
      const result = await fnRef.current()
      if (!aliveRef.current) return
      setData((previous) => (keepData && previous === undefined ? result : result))
      setError(null)
    } catch (err) {
      if (!aliveRef.current) return
      setError(err instanceof Error ? err : new Error(String(err)))
    } finally {
      if (!aliveRef.current) return
      setLoading(false)
      setRefreshing(false)
    }
  }, [enabled, keepData])

  useEffect(() => {
    aliveRef.current = true
    if (!enabled) {
      setLoading(false)
      return () => {
        aliveRef.current = false
      }
    }
    load(false)
    let timer: ReturnType<typeof setInterval> | undefined
    if (interval && interval > 0) {
      timer = setInterval(() => load(true), interval)
    }
    return () => {
      aliveRef.current = false
      if (timer) clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, interval, enabled, ...deps])

  return { data, error, loading, refreshing, refresh: () => load(true), reload: () => load(false), setData }
}

export function useNow(interval = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(timer)
  }, [interval])
  return now
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: string) => {
    setToasts((items) => items.filter((item) => item.id !== id))
  }, [])
  const notify = useCallback(
    (title: string, message?: string, tone: Toast['tone'] = 'info') => {
      const id = makeId()
      setToasts((items) => [...items.slice(-3), { id, title, message, tone }])
      setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 5000)
      return id
    },
    [dismiss],
  )
  return { toasts, notify, dismiss }
}

export function useHashRoute<T extends string>(fallback: T, allowed: readonly T[]) {
  const read = useCallback((): T => {
    const raw = window.location.hash.replace(/^#\/?/, '')
    return (allowed.includes(raw as T) ? raw : fallback) as T
  }, [allowed, fallback])
  const [route, setRoute] = useState<T>(read)
  useEffect(() => {
    const onChange = () => setRoute(read())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [read])
  const navigate = useCallback((next: T) => {
    window.location.hash = `/${next}`
    setRoute(next)
  }, [])
  return [route, navigate] as const
}

export function useDebouncedValue<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function useMountedRef() {
  const ref = useRef(true)
  useEffect(() => {
    ref.current = true
    return () => {
      ref.current = false
    }
  }, [])
  return ref
}
