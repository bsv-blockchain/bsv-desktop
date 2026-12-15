/**
 * The app's toasts, drawn by Sonner (bottom centre, stacked cards; see components/Toasts.tsx).
 *
 * One small API for the whole app, so call sites don't depend on the library:
 *   toast.success('Settings applied.')
 *   toast.error("Couldn't open your wallet")             // stays until dismissed (WCAG 2.2.1)
 *   const id = toast.info('Downloading update…'); toast.update(id, { render: 'Done', type: 'success' })
 *   toast.info('Certifier removed', { action: { label: 'Undo', onClick } })
 *
 * Screen readers: every toast is announced once by components/Toasts.tsx, politely, or at once
 * for errors (WCAG 4.1.3). Sonner's own live region is turned off there so nothing is read twice.
 */
import type { ReactNode } from 'react'
import { toast as sonner } from 'sonner'

import { plainWalletError } from './walletErrors'

export type Id = string | number
export type ToastType = 'success' | 'error' | 'info' | 'warning'

export interface ToastOptions {
  /** ms on screen; false keeps it until dismissed. Default: errors stay, others 6s. */
  autoClose?: number | false
  /** reuse an id to replace a toast in place */
  toastId?: Id
  /** one button in the toast (Undo, Retry…) */
  action?: { label: string; onClick: () => void }
  /** called once when the toast leaves, however it leaves */
  onClose?: () => void
}

const DEFAULT_MS = 6000
const active = new Set<Id>()
type Announce = (text: string, type: ToastType) => void
let announce: Announce = () => {}
/** components/Toasts.tsx registers the live regions that read toasts out. */
export function setToastAnnouncer(fn: Announce | null): void { announce = fn ?? (() => {}) }

const textOf = (message: ReactNode): string => (typeof message === 'string' || typeof message === 'number' ? String(message) : '')

function show(type: ToastType, message: ReactNode, options: ToastOptions = {}): Id {
  // The wallet's developer-facing errors ("Storage method createAction failed: Insufficient funds…") in plain words.
  if (typeof message === 'string' && (type === 'error' || type === 'warning')) message = plainWalletError(message)
  const duration = options.autoClose === false ? Infinity : options.autoClose ?? (type === 'error' ? Infinity : DEFAULT_MS)
  let closed = false
  const finish = (id: Id) => { active.delete(id); if (!closed) { closed = true; options.onClose?.() } }
  // Sonner removes a toast whose action was pressed without calling onDismiss: close it here.
  let shown: Id | undefined
  const id = sonner[type](message, {
    id: options.toastId,
    duration,
    action: options.action ? { label: options.action.label, onClick: () => { options.action!.onClick(); if (shown !== undefined) finish(shown) } } : undefined,
    onDismiss: t => finish(t.id),
    onAutoClose: t => finish(t.id),
  })
  shown = id
  active.add(id)
  const text = textOf(message)
  if (text) announce(options.action ? `${text}. ${options.action.label}` : text, type)
  return id
}

export const toast = {
  success: (message: ReactNode, options?: ToastOptions) => show('success', message, options),
  error: (message: ReactNode, options?: ToastOptions) => show('error', message, options),
  info: (message: ReactNode, options?: ToastOptions) => show('info', message, options),
  warning: (message: ReactNode, options?: ToastOptions) => show('warning', message, options),
  /** Replace a toast's text and type in place (Sonner updates by id). */
  update: (id: Id, { render, type = 'info', autoClose }: { render: ReactNode; type?: ToastType; autoClose?: number | false }) =>
    show(type, render, { toastId: id, autoClose }),
  /** A working toast with a spinner; replace it with toast.update(id, …) or remove it with toast.dismiss(id). */
  loading: (message: string) => { const id = sonner.loading(message, { duration: Infinity }); announce(message, 'info'); return id },
  isActive: (id: Id) => active.has(id),
  dismiss: (id?: Id) => { sonner.dismiss(id) },
  /** A toast that follows a promise: pending, then success or error (which, like every error, stays until dismissed). */
  promise: <T,>(promise: Promise<T>, messages: { pending: string; success: string; error: string }) => {
    announce(messages.pending, 'info')
    sonner.promise(promise, {
      loading: messages.pending,
      success: { message: messages.success, duration: DEFAULT_MS },
      error: { message: messages.error, duration: Infinity },
    })
    promise.then(() => announce(messages.success, 'success'), () => announce(messages.error, 'error'))
    return promise
  },
}

/**
 * Every copy says so in a toast ("Copied", or "Payment link copied" when the button names what),
 * briefly; a failed copy stays until dismissed. Toasts are read out by components/Toasts.tsx.
 */
export function toastCopied(ok: boolean, t: (key: string) => string, message?: string): void {
  if (ok) toast.success(message || t('copy_copied'), { autoClose: 2000 })
  else toast.error(t('copy_failed'))
}
