import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  X,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { useEffect, useId, useState, type ReactNode } from 'react'
import type { ServerState, Toast } from '../types'
import { cn, initials } from '../lib/utils'

export function RuneLogo({ size = 44, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`rune-${id}`} x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop stopColor="#f5dda2" />
          <stop offset="0.5" stopColor="#d9b56b" />
          <stop offset="1" stopColor="#9f7a35" />
        </linearGradient>
        <radialGradient id={`halo-${id}`} cx="0.5" cy="0.45" r="0.55">
          <stop stopColor="#d9b56b" stopOpacity="0.28" />
          <stop offset="1" stopColor="#d9b56b" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill={`url(#halo-${id})`} />
      <path
        d="M32 3.5 57.5 18v28L32 60.5 6.5 46V18L32 3.5Z"
        fill="rgba(9,14,12,0.82)"
        stroke={`url(#rune-${id})`}
        strokeWidth="1.4"
      />
      <path d="M32 12.5v39" stroke={`url(#rune-${id})`} strokeWidth="1.8" strokeLinecap="round" />
      <path
        d="M32 20.5 19.5 34.5M32 20.5l12.5 14M19.5 39.5h25"
        stroke={`url(#rune-${id})`}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="32" cy="32" r="3.2" fill="#f0cf8a" opacity="0.85" />
    </svg>
  )
}

export function StatusDot({ state, className }: { state: ServerState; className?: string }) {
  const tone =
    state === 'running'
      ? 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.75)]'
      : state === 'starting' || state === 'stopping'
        ? 'bg-rune shadow-[0_0_12px_rgba(217,181,107,0.7)]'
        : state === 'failed'
          ? 'bg-blood shadow-[0_0_12px_rgba(201,97,77,0.7)]'
          : 'bg-mist/40'
  return (
    <span className={cn('relative inline-flex h-2 w-2 rounded-full', tone, className)}>
      {state === 'running' && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/60" />}
    </span>
  )
}

const stateLabels: Record<ServerState, string> = {
  running: 'Realm online',
  stopped: 'Realm sleeping',
  starting: 'Waking the realm',
  stopping: 'Closing the gates',
  failed: 'Needs attention',
  unknown: 'Unknown',
}

export function StatusPill({ state, className }: { state: ServerState; className?: string }) {
  const tone =
    state === 'running'
      ? 'border-emerald-400/25 bg-emerald-400/[0.075] text-emerald-200'
      : state === 'failed'
        ? 'border-blood/30 bg-blood/[0.08] text-[#eeab9d]'
        : state === 'starting' || state === 'stopping'
          ? 'border-rune/25 bg-rune/[0.08] text-gold'
          : 'border-white/[0.09] bg-white/[0.035] text-mist/70'
  return (
    <span className={cn('inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-medium', tone, className)}>
      <StatusDot state={state} />
      {stateLabels[state]}
    </span>
  )
}

export function Card({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode
  className?: string
  as?: 'div' | 'section' | 'article'
}) {
  return <Tag className={cn('glass p-5 sm:p-6', className)}>{children}</Tag>
}

export function SectionHeader({
  eyebrow,
  title,
  description,
  action,
  className,
}: {
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-4', className)}>
      <div>
        {eyebrow && <div className="label mb-2">{eyebrow}</div>}
        <h2 className="display-title">{title}</h2>
        {description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-mist/55">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function IconButton({
  label,
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} className={cn('btn-icon', className)} {...props}>
      {children}
    </button>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  description?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex w-full items-center justify-between gap-5 rounded-xl border border-white/[0.065] bg-black/10 px-4 py-3.5 text-left transition hover:border-white/[0.12]',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      <span>
        <span className="block text-sm font-medium text-[#ece5d4]">{label}</span>
        {description && <span className="mt-1 block text-xs leading-relaxed text-mist/50">{description}</span>}
      </span>
      <span
        className={cn(
          'relative h-6 w-11 shrink-0 rounded-full border transition-all duration-300',
          checked ? 'border-rune/50 bg-rune/25' : 'border-white/[0.12] bg-white/[0.04]',
        )}
      >
        <span
          className={cn(
            'absolute top-1/2 h-4 w-4 -translate-y-1/2 rounded-full transition-all duration-300',
            checked ? 'left-[23px] bg-gold shadow-glow-sm' : 'left-1 bg-mist/45',
          )}
        />
      </span>
    </button>
  )
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  width?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
        <motion.div
          className={cn('glass-strong relative w-full overflow-hidden', width)}
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.99 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
        >
          <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-6 py-5">
            <div>
              <h3 className="font-display text-xl font-semibold text-[#f0e8d6]">{title}</h3>
              {description && <p className="mt-1.5 text-sm leading-relaxed text-mist/55">{description}</p>}
            </div>
            <button type="button" onClick={onClose} className="btn-icon -mr-1 -mt-1" aria-label="Close dialog">
              <X size={16} />
            </button>
          </div>
          {children && <div className="px-6 py-5">{children}</div>}
          {footer && <div className="flex flex-wrap justify-end gap-3 border-t border-white/[0.06] px-6 py-4">{footer}</div>}
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  tone = 'primary',
  busy,
  children,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  tone?: 'primary' | 'danger'
  busy?: boolean
  children?: ReactNode
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      width="max-w-md"
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy && <Loader2 size={15} className="animate-spin" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  )
}

export function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  return createPortal(
    <div className="fixed bottom-5 right-5 z-[60] flex w-[min(92vw,380px)] flex-col gap-2.5">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon = toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertTriangle : Info
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, x: 24, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 16, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 380, damping: 30 }}
              className={cn(
                'glass-strong flex items-start gap-3 p-4',
                toast.tone === 'success' && 'border-emerald-400/20',
                toast.tone === 'error' && 'border-blood/25',
              )}
            >
              <Icon
                size={18}
                className={cn(
                  'mt-0.5 shrink-0',
                  toast.tone === 'success' ? 'text-emerald-300' : toast.tone === 'error' ? 'text-[#e9a193]' : 'text-frost',
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-[#eee7d6]">{toast.title}</div>
                {toast.message && <div className="mt-1 text-xs leading-relaxed text-mist/55">{toast.message}</div>}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="text-mist/40 transition hover:text-mist"
                aria-label="Dismiss"
              >
                <X size={15} />
              </button>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>,
    document.body,
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] px-6 py-12 text-center', className)}>
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-rune/20 bg-rune/[0.06] text-rune/80">
        {icon}
      </div>
      <h3 className="font-display text-lg text-[#e9e1cf]">{title}</h3>
      {description && <p className="mt-2 max-w-sm text-sm leading-relaxed text-mist/50">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton', className)} />
}

export function Avatar({ name, size = 'md', className }: { name: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const hue = Array.from(name).reduce((acc, char) => acc + char.charCodeAt(0), 0) % 360
  const sizes = { sm: 'h-8 w-8 text-[10px]', md: 'h-10 w-10 text-xs', lg: 'h-12 w-12 text-sm' }
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-white/10 font-semibold tracking-wide text-[#f1e8d3] shadow-inner',
        sizes[size],
        className,
      )}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 28% 24%), hsl(${(hue + 42) % 360} 32% 15%))`,
      }}
    >
      {initials(name) || '?'}
    </span>
  )
}

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const input = document.createElement('textarea')
      input.value = value
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }
  return (
    <button type="button" onClick={copy} className={cn('btn-ghost px-2.5 py-1.5 text-xs', className)}>
      {copied ? <Check size={13} className="text-emerald-300" /> : <Copy size={13} />}
      {copied ? 'Copied' : label}
    </button>
  )
}

export function ProgressBar({ value, tone = 'rune', className }: { value: number; tone?: 'rune' | 'emerald' | 'blood'; className?: string }) {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-white/[0.06]', className)}>
      <div
        className={cn(
          'h-full rounded-full transition-all duration-500',
          tone === 'rune' && 'bg-gradient-to-r from-rune/60 to-gold',
          tone === 'emerald' && 'bg-gradient-to-r from-emerald-500/60 to-emerald-300',
          tone === 'blood' && 'bg-gradient-to-r from-blood/60 to-[#e6a193]',
        )}
        style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

export function Field({
  label,
  hint,
  children,
  className,
  required,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
  required?: boolean
}) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-2 flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-mist/75">
          {label}
          {required && <span className="ml-1 text-rune/70">*</span>}
        </span>
        {hint && <span className="text-[11px] text-mist/40">{hint}</span>}
      </span>
      {children}
    </label>
  )
}
