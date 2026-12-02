import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  Compass,
  Layers,
  Loader2,
  MapPin,
  Mountain,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { Player, Status } from '../types'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { cn } from '../lib/utils'
import { Card, SectionHeader } from './ui'
import { PlayerDetailsModal } from './PlayerDetails'

// The coordinate layer is deliberately zoomed in around spawn. WebMap's
// terrain render covers (texture_size / 2) * pixel_size game units, so the
// terrain layer needs its own scale or markers/grid do not line up.
const COORDINATE_RADIUS = 2100
const TERRAIN_RADIUS = (2048 / 2) * 12
const COORDINATE_MARKS = [-2000, -1500, -1000, -500, 0, 500, 1000, 1500, 2000]
const TERRAIN_MARKS = [-10000, -7500, -5000, -2500, 0, 2500, 5000, 7500, 10000]

type MapMarker = {
  name: string
  x: number
  z: number
  hp?: number
  admin?: boolean
  player?: Player
}

function plot(x: number, z: number, radius = COORDINATE_RADIUS) {
  return {
    left: ((x + radius) / (radius * 2)) * 1000,
    top: ((radius - z) / (radius * 2)) * 1000,
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

// WebMap has shipped players as both an array and a name-keyed object. Never let
// an unexpected shape crash the whole map view.
function extractWebMapPlayers(value: unknown): Array<{ name: string; x: number; z: number }> {
  if (!value || typeof value !== 'object') return []
  const entries = Array.isArray(value)
    ? value
    : Object.entries(value as Record<string, unknown>).map(([name, entry]) => ({
        ...(entry && typeof entry === 'object' ? entry : {}),
        name: (entry as { name?: unknown } | null)?.name ?? name,
      }))
  return entries.flatMap((entry) => {
    const item = entry as Record<string, unknown>
    const x = typeof item.x === 'number' ? item.x : typeof item.X === 'number' ? item.X : null
    const z = typeof item.z === 'number' ? item.z : typeof item.Z === 'number' ? item.Z : null
    if (x === null || z === null) return []
    return [{ name: String(item.name ?? item.Name ?? 'Viking'), x, z }]
  })
}

export function Map({
  status,
  notify,
}: {
  status?: Status
  notify: (title: string, message?: string, tone?: 'success' | 'error' | 'info') => void
}) {
  const [layer, setLayer] = useState<'coordinate' | 'terrain'>('coordinate')
  const { data, error, loading, refresh, refreshing } = useAsync(() => api.players(), [], { interval: 15000 })
  const mapHealth = useAsync(() => api.mapHealth(), [], { interval: 30000 })
  const mapState = useAsync(() => api.mapState(), [], { interval: 30000, enabled: layer === 'terrain' })
  const [tick, setTick] = useState(0)
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const [detailsPlayer, setDetailsPlayer] = useState<Player | null>(null)
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const mapRef = useRef<HTMLDivElement | null>(null)

  const players = data?.players || status?.players || []
  const plotted = useMemo(
    () => players.filter((player) => player.online && player.coordinates),
    [players],
  )
  const rconReady = Boolean(status?.rcon.connected)
  const terrainReady = Boolean(mapHealth.data?.map.connected)
  const radius = layer === 'terrain' ? TERRAIN_RADIUS : COORDINATE_RADIUS
  const gridMarks = layer === 'terrain' ? TERRAIN_MARKS : COORDINATE_MARKS

  const rconMarkers: MapMarker[] = plotted.map((player) => ({
    name: player.name,
    x: player.coordinates!.x,
    z: player.coordinates!.z,
    hp: player.hp,
    admin: player.admin,
    player,
  }))
  const webMapMarkers: MapMarker[] = extractWebMapPlayers(mapState.data?.players).map((entry) => ({
    name: entry.name,
    x: entry.x,
    z: entry.z,
    player: plotted.find((player) => player.name === entry.name),
  }))
  const markers = layer === 'terrain' && webMapMarkers.length ? webMapMarkers : rconMarkers

  useEffect(() => {
    if (layer !== 'terrain') return
    const timer = setInterval(() => setTick((value) => value + 1), 30000)
    return () => clearInterval(timer)
  }, [layer])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { px: event.clientX, py: event.clientY, x: view.x, y: view.y }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current
    if (!start) return
    const dx = event.clientX - start.px
    const dy = event.clientY - start.py
    setView((current) => ({ ...current, x: start.x + dx, y: start.y + dy }))
  }
  const onPointerUp = () => {
    drag.current = null
  }
  useEffect(() => {
    const element = mapRef.current
    if (!element) return
    // React attaches wheel listeners as passive, so preventDefault() in an
    // onWheel prop cannot stop the page from scrolling. Use a native,
    // non-passive listener instead.
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      setView((current) => ({
        ...current,
        scale: clamp(current.scale + (event.deltaY < 0 ? 0.15 : -0.15), 0.75, 4),
      }))
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [])

  const resetView = () => setView({ scale: 1, x: 0, y: 0 })
  const unavailable = layer === 'coordinate' ? !rconReady : !terrainReady

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Cartography"
          title="Realm map"
          description="Track living Vikings over a coordinate grid, or switch to the optional server-rendered terrain layer."
        />
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-white/[0.07] bg-black/25 p-1">
            <button
              type="button"
              onClick={() => setLayer('coordinate')}
              className={cn('btn-tab', layer === 'coordinate' && 'btn-tab-active')}
            >
              <Compass size={13} /> Coordinates
            </button>
            <button
              type="button"
              onClick={() => setLayer('terrain')}
              className={cn('btn-tab', layer === 'terrain' && 'btn-tab-active')}
            >
              <Mountain size={13} /> Terrain
            </button>
          </div>
          <button type="button" onClick={() => { refresh(); mapHealth.refresh(); setTick((value) => value + 1) }} className="btn-ghost" disabled={refreshing}>
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {unavailable && (
        <Card className="border-rune/15 bg-rune/[0.025]">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rune/20 bg-rune/[0.06] text-rune/80">
              {layer === 'terrain' ? <Layers size={16} /> : <WifiOff size={16} />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-[#eee6d3]">
                {layer === 'terrain' ? 'Terrain map is not available' : 'Live markers need RCON'}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-mist/50">
                {layer === 'terrain'
                  ? 'Install the optional server-side WebMap plugin to render the world. The coordinate map keeps working without it.'
                  : 'The optional RCON plugin is not connected. Install it on the host to plot live player positions.'}
              </p>
              <div className="mt-3 rounded-lg border border-white/[0.06] bg-black/20 px-3 py-2 font-mono text-[10px] text-mist/55">
                {layer === 'terrain'
                  ? 'sudo bash /path/to/kit/deploy/install-webmap.sh'
                  : 'sudo bash /path/to/kit/deploy/install-rcon.sh'}
              </div>
            </div>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-gold/15 bg-gold/[0.05] text-gold/75">
              {layer === 'terrain' ? <Mountain size={15} /> : <MapPin size={15} />}
            </span>
            <div>
              <div className="text-sm font-medium text-[#eee7d6]">{layer === 'terrain' ? 'World render' : 'Coordinate grid'}</div>
              <div className="text-[10px] text-mist/40">
                {layer === 'terrain'
                  ? mapState.data?.world ? `${String(mapState.data.world)} · day ${String(mapState.data.day ?? '—')}` : 'Server-rendered terrain'
                  : `${plotted.length} live ${plotted.length === 1 ? 'marker' : 'markers'} · north is up`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" className="btn-icon h-8 w-8" onClick={() => setView((v) => ({ ...v, scale: clamp(v.scale - 0.2, 0.75, 4) }))} aria-label="Zoom out">
              <ZoomOut size={14} />
            </button>
            <span className="w-12 text-center font-mono text-[10px] text-mist/45">{Math.round(view.scale * 100)}%</span>
            <button type="button" className="btn-icon h-8 w-8" onClick={() => setView((v) => ({ ...v, scale: clamp(v.scale + 0.2, 0.75, 4) }))} aria-label="Zoom in">
              <ZoomIn size={14} />
            </button>
            <button type="button" className="btn-ghost ml-1" onClick={resetView}>Reset</button>
          </div>
        </div>

        <div
          ref={mapRef}
          className="relative aspect-square w-full touch-none overflow-hidden bg-[#0a1414] select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div
            className="absolute inset-0"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: 'center center' }}
          >
            {layer === 'terrain' && terrainReady && (
              <>
                <img
                  src={api.mapImageUrl('image', tick)}
                  alt="Valheim terrain render"
                  draggable={false}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
                <img
                  src={api.mapImageUrl('fog', tick)}
                  alt="Explored areas"
                  draggable={false}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover mix-blend-multiply"
                />
              </>
            )}

            <svg viewBox="0 0 1000 1000" className="pointer-events-none absolute inset-0 h-full w-full">
              <defs>
                <pattern id="fine-grid" width="50" height="50" patternUnits="userSpaceOnUse">
                  <path d="M 50 0 L 0 0 0 50" fill="none" stroke="#d8c89a" strokeOpacity="0.045" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="1000" height="1000" fill="url(#fine-grid)" />
              {gridMarks.map((value) => {
                const point = plot(value, value, radius)
                return (
                  <g key={value} stroke="#d8c89a" strokeOpacity={value === 0 ? 0.24 : 0.12} strokeWidth={value === 0 ? 2 : 1}>
                    <line x1={point.left} y1="0" x2={point.left} y2="1000" />
                    <line x1="0" y1={point.top} x2="1000" y2={point.top} />
                    <text x={point.left + 6} y="24" fill="#d8c89a" fillOpacity="0.35" fontSize="16" stroke="none" fontFamily="monospace">{value}</text>
                    <text x="10" y={point.top - 6} fill="#d8c89a" fillOpacity="0.35" fontSize="16" stroke="none" fontFamily="monospace">{value}</text>
                  </g>
                )
              })}
              <circle cx="500" cy="500" r="6" fill="#d8c89a" fillOpacity="0.45" />
            </svg>

            {markers.map((marker) => {
              const point = plot(marker.x, marker.z, radius)
              return (
                <button
                  key={`${layer}-${marker.name}`}
                  type="button"
                  onClick={() => { if (marker.player) setDetailsPlayer(marker.player) }}
                  title={`${marker.name} · X ${marker.x.toFixed(0)} · Z ${marker.z.toFixed(0)} · HP ${marker.hp ?? '?'}`}
                  className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${point.left / 10}%`, top: `${point.top / 10}%` }}
                >
                  <span className="relative flex h-9 w-9 items-center justify-center">
                    <span className={cn('absolute h-7 w-7 rounded-full border-2', marker.admin ? 'border-gold/70 bg-gold/15' : 'border-emerald-300/60 bg-emerald-400/10')} />
                    <span className={cn('h-2.5 w-2.5 rounded-full', marker.admin ? 'bg-gold' : 'bg-emerald-300')} />
                  </span>
                  <span className="pointer-events-none absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-[#e8e0cf]">
                    {marker.name}
                  </span>
                </button>
              )
            })}
          </div>

          {loading && !players.length && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-mist/45">
              <Loader2 size={15} className="animate-spin" /> Reading coordinates…
            </div>
          )}
          {error && !players.length && (
            <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-xs text-[#e9a193]">
              {error instanceof Error ? error.message : String(error)}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-white/[0.06] px-5 py-3 text-[10px] text-mist/45">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-300" /> Viking</span>
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-gold" /> Admin</span>
          <span className="flex items-center gap-1.5"><ShieldAlert size={11} /> Markers require RCON</span>
          <span className="ml-auto">
            {layer === 'terrain' ? 'Dark areas are unexplored · drag to pan · scroll to zoom' : 'Drag to pan · scroll to zoom · click a marker for details'}
          </span>
        </div>
      </Card>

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
