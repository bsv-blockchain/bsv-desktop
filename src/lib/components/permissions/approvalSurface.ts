/**
 * Where the permission prompts draw: the bottom sheet in this window ('sheet'), or the popup by
 * the tray icon ('panel') while the app is in the background (electron/approvalPanel.ts).
 *
 * The popup is a window this page opens (`window.open('about:blank', PANEL_FRAME_NAME)`) and draws
 * into with a React portal: the same PermissionSheet content, the same grant and deny calls and the
 * same state as the bottom sheet, so the two can't drift apart. Main makes that window a popup
 * (no frame, by the tray icon, shown without taking focus) and refuses any other window.
 *
 * - A request that needs the user asks main where to go (`requestApprovalFocus`). 'panel' opens the
 *   popup instead of bringing the window forward.
 * - When nothing is waiting any more, the popup closes (`releaseApprovalFocus`), without handing
 *   focus back, since it never took it.
 * - The app's window coming forward (main's `approvals:use-sheet`), or a step that needs typing
 *   (`moveApprovalsToApp`, e.g. the payment check), moves the prompt back into the bottom sheet.
 * - While the wallet is locked, main can ask for the popup with an unlock card (`locked`).
 */
import { useSyncExternalStore } from 'react'
import createCache, { type EmotionCache } from '@emotion/cache'

export const PANEL_FRAME_NAME = 'bsv-approval-panel'
/** closing waits this long, so a request right after the last one reuses the popup */
const CLOSE_DELAY_MS = 300

export interface ApprovalSurfaceState {
  mode: 'sheet' | 'panel'
  /** the popup's window, document root and style cache while it is open */
  win: Window | null
  root: HTMLElement | null
  cache: EmotionCache | null
  /** a request waits for the wallet to be unlocked: the popup shows the unlock card */
  locked: { site: string } | null
  /** prompts drawn in the popup now (the unlock card only shows when there are none) */
  sheets: number
}

const SHEET: ApprovalSurfaceState = { mode: 'sheet', win: null, root: null, cache: null, locked: null, sheets: 0 }
let state: ApprovalSurfaceState = SHEET
const listeners = new Set<() => void>()
let closeTimer: ReturnType<typeof setTimeout> | null = null

function set (next: Partial<ApprovalSurfaceState>) {
  state = { ...state, ...next }
  listeners.forEach(listener => listener())
}

export function subscribeApprovalSurface (listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const getApprovalSurface = () => state

export function useApprovalSurface (): ApprovalSurfaceState {
  return useSyncExternalStore(subscribeApprovalSurface, getApprovalSurface, getApprovalSurface)
}

const bridge = () => (typeof window === 'undefined' ? undefined : window.electronAPI?.approvals)

/**
 * Copies this page's styles into the popup: the app's fonts, CssBaseline and the styles already in
 * use. Emotion's production sheets keep their rules in the CSSOM, not as text, so rules are read
 * one by one where a style element has no text.
 */
function copyStyles (from: Document, to: Document) {
  for (const node of Array.from(from.head.querySelectorAll('link[rel="stylesheet"], style'))) {
    if (node instanceof HTMLLinkElement) {
      const link = to.createElement('link')
      link.rel = 'stylesheet'
      link.href = node.href
      to.head.appendChild(link)
      continue
    }
    const style = node as HTMLStyleElement
    let text = style.textContent || ''
    if (!text.trim() && style.sheet) {
      try { text = Array.from(style.sheet.cssRules).map(rule => rule.cssText).join('\n') } catch { /* not readable */ }
    }
    if (!text.trim()) continue
    const copy = to.createElement('style')
    copy.textContent = text
    to.head.appendChild(copy)
  }
}

function cancelClose () {
  if (closeTimer !== null) clearTimeout(closeTimer)
  closeTimer = null
}

/** Opens the popup's window (or keeps the open one). False when the window couldn't be opened. */
export function openApprovalPanel (): boolean {
  cancelClose()
  if (state.win && !state.win.closed && state.root) {
    if (state.mode !== 'panel') set({ mode: 'panel' })
    return true
  }
  const win = window.open('about:blank', PANEL_FRAME_NAME, 'popup,width=380,height=240')
  if (!win) return false
  let doc: Document
  try { doc = win.document } catch { try { win.close() } catch { /* gone */ } return false }
  doc.title = document.title
  doc.documentElement.lang = document.documentElement.lang
  doc.documentElement.dir = document.documentElement.dir
  copyStyles(document, doc)
  doc.body.style.margin = '0'
  doc.body.style.overflow = 'hidden'
  const root = doc.createElement('div')
  root.id = 'approval-panel-root'
  doc.body.appendChild(root)
  const cache = createCache({ key: 'apanel', container: doc.head })
  // Closed some other way (the system): the prompt goes back to the bottom sheet.
  win.addEventListener('pagehide', () => { if (state.win === win) set({ ...SHEET, locked: state.locked }) })
  set({ mode: 'panel', win, root, cache })
  return true
}

function closePanelNow () {
  cancelClose()
  const win = state.win
  set({ mode: 'sheet', win: null, root: null, cache: null, sheets: 0 })
  // Main fades it out and closes it; the last card stays on screen while it fades (ApprovalPanel.tsx).
  const api = bridge()
  if (win && !win.closed && api?.closePanel) { api.closePanel(); return }
  try { if (win && !win.closed) win.close() } catch { /* gone */ }
}

/** Closes the popup once nothing is shown in it (a moment later, so a next request can reuse it). */
export function closeApprovalPanelWhenIdle () {
  if (!state.win) { if (state.mode !== 'sheet') set({ mode: 'sheet' }); return }
  cancelClose()
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (state.sheets === 0 && !state.locked) closePanelNow()
  }, CLOSE_DELAY_MS)
}

/**
 * A request needs the user (the first in the queue). Asks main where: the popup, or the window
 * brought forward the way it always was (`bringForward`).
 */
export async function requestApprovalFocus (bringForward: () => Promise<void>): Promise<void> {
  const api = bridge()
  if (api) {
    let route: 'sheet' | 'panel' = 'sheet'
    try { route = await api.route('permission') } catch { /* older main: the window */ }
    if (route === 'panel' && openApprovalPanel()) return
  }
  if (state.win) closePanelNow()
  await bringForward()
}

/**
 * Nothing is waiting any more. In the popup: close it, and leave focus alone (it never took it).
 * Returns true when it was the popup, so the caller doesn't hand focus back.
 */
export function releaseApprovalFocus (): boolean {
  if (state.mode !== 'panel') return false
  closeApprovalPanelWhenIdle()
  return true
}

/** The request goes on in the app's window (main: the window came forward). */
export function moveApprovalsToSheet () {
  if (state.mode === 'panel' || state.win) closePanelNow()
}

/**
 * A step needs the keyboard and the whole app (the payment check's password or Touch ID): the
 * popup closes and the window comes forward with the prompt in its bottom sheet.
 */
export async function moveApprovalsToApp (bringForward: () => Promise<void>): Promise<void> {
  if (state.mode !== 'panel' && !state.win) return
  closePanelNow()
  await bringForward()
}

/** Main: a request waits for the wallet to be unlocked (or stopped waiting, null). */
export function setApprovalLocked (request: { site: string } | null) {
  if (request) {
    set({ locked: { site: String(request.site || '').slice(0, 200) } })
    openApprovalPanel()
  } else {
    set({ locked: null })
    if (state.sheets === 0) closeApprovalPanelWhenIdle()
  }
}

/** A prompt started or stopped drawing in the popup. */
export function countPanelSheet (delta: 1 | -1) {
  set({ sheets: Math.max(0, state.sheets + delta) })
  if (delta === -1 && state.sheets === 0 && !state.locked && state.mode === 'panel') {
    // The queue moves to the next request within a render or two; close only if none follows.
    closeApprovalPanelWhenIdle()
  }
}

/** for tests */
export function _resetApprovalSurface () { cancelClose(); state = SHEET; listeners.clear() }
