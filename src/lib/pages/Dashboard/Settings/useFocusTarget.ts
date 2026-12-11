/**
 * Landing on one setting, from Settings search or the ⌘K palette: the page opened with
 * `?focus=<anchor>` (or `#anchor`) scrolls the control into view, moves focus to it (WCAG 2.4.3:
 * focus goes where the eye goes, not only the scroll) and pulses a focus ring for 1.2 s. With
 * reduced motion it jumps without the pulse or smooth scrolling.
 *
 *   useFocusTarget({ ready: pageLoaded, reveal: anchor => { if (anchor.startsWith('perm-')) setExpanded(true) } })
 *
 * The anchor is an element id, or a `data-settings-anchor` wrapper. A wrapper focuses its chosen
 * control (the selected radio or toggle) or its first one; any other element that can't take
 * focus gets tabindex="-1". `&label=<translation key>` picks the control inside the anchor with
 * that visible label (a field, switch or button), for components that have no ids of their own.
 * Controls that appear late (loaded data, a panel opening) are waited for, up to three seconds;
 * then the index entry's fallback (its section) is used.
 *
 * The network sheet isn't a page: `openNetworkSettings(anchor)` opens it at a field.
 */
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useTheme } from '@mui/material/styles'

import { normalizeSettingsText } from './settingsHub'
import { settingByAnchor } from './settingsIndex'

/** How long the ring pulses. */
export const FOCUS_PULSE_MS = 1200
/** How long to wait for a control that isn't drawn yet. */
export const FOCUS_WAIT_MS = 3000

/** Opens the network sheet (NetworkSettingsDialog); `detail.focus` names a field to land on. */
export const OPEN_NETWORK_SETTINGS_EVENT = 'open-network-settings'
export interface OpenNetworkSettingsDetail { focus?: string }
export function openNetworkSettings(focus?: string) {
  window.dispatchEvent(new CustomEvent<OpenNetworkSettingsDetail>(OPEN_NETWORK_SETTINGS_EVENT, { detail: focus ? { focus } : {} }))
}

/** Where a link asks to land: `?focus=` first, then the hash. */
export function readFocusRequest(search: string, hash: string): { anchor: string; label?: string } | null {
  const params = new URLSearchParams(search)
  const anchor = params.get('focus') || (hash.length > 1 ? decodeURIComponent(hash.slice(1)) : '')
  if (!anchor) return null
  const label = params.get('label') || undefined
  return { anchor, label }
}

const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [role="combobox"], [role="radio"], [role="switch"], [tabindex]:not([tabindex="-1"])'
const CHOSEN = 'input:checked, [aria-checked="true"], [aria-pressed="true"]'

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function shown(element: Element): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false
  return getComputedStyle(element).visibility !== 'hidden'
}

/** Inside `container`, the control whose visible label (or text) starts with `text`. */
export function findLabelledControl(container: Element, text: string): HTMLElement | null {
  const wanted = normalizeSettingsText(text)
  if (!wanted) return null
  const reads = (element: Element) => normalizeSettingsText(element.textContent || '').startsWith(wanted)
  for (const label of Array.from(container.querySelectorAll('label'))) {
    if (!reads(label)) continue
    const target = (label as HTMLLabelElement).htmlFor ? document.getElementById((label as HTMLLabelElement).htmlFor) : label.querySelector<HTMLElement>(FOCUSABLE)
    if (target) return target
    // A field's label without for=: the control in the same form control.
    const sibling = label.closest('.MuiFormControl-root')?.querySelector<HTMLElement>(FOCUSABLE)
    if (sibling) return sibling
    // A Select's label names its combobox by aria-labelledby.
    if (label.id) { const named = container.querySelector<HTMLElement>(`[aria-labelledby~="${CSS.escape(label.id)}"]`); if (named) return named }
  }
  return Array.from(container.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')).find(reads) || null
}

/** The anchor's element, and whether it is the exact control asked for (not just its container). */
function resolve(anchor: string, label?: string): { element: HTMLElement; exact: boolean } | null {
  const element = document.getElementById(anchor) || document.querySelector<HTMLElement>(`[data-settings-anchor="${CSS.escape(anchor)}"]`)
  if (!element) return null
  if (!label) return { element, exact: true }
  const control = findLabelledControl(element, label)
  return control ? { element: control, exact: true } : { element, exact: false }
}

/** What takes focus for an anchor element: itself, or (a wrapper) its chosen or first control. */
function focusTargetOf(element: HTMLElement): HTMLElement {
  if (element.matches(FOCUSABLE)) return element
  if (element.hasAttribute('data-settings-anchor')) {
    const inner = element.querySelector<HTMLElement>(CHOSEN) || element.querySelector<HTMLElement>(FOCUSABLE)
    if (inner) return inner
  }
  return element
}

/** What the ring goes around: the wrapper, or a control's visible box (a switch's hidden input isn't). */
function pulseTargetOf(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>('[data-settings-anchor]')
    || element.closest<HTMLElement>('.MuiFormControlLabel-root, .MuiInputBase-root, .MuiSwitch-root, .MuiToggleButtonGroup-root')
    || element
}

export function pulse(element: HTMLElement, color: string) {
  if (prefersReducedMotion() || typeof element.animate !== 'function') return
  element.animate([
    { boxShadow: `0 0 0 0 ${color}` },
    { boxShadow: `0 0 0 4px ${color}`, offset: 0.2 },
    { boxShadow: `0 0 0 4px ${color}`, offset: 0.65 },
    { boxShadow: '0 0 0 8px transparent' },
  ], { duration: FOCUS_PULSE_MS, easing: 'ease-out' })
}

/** Scroll to, focus and pulse one element. */
export function landOn(element: HTMLElement, color: string) {
  const target = focusTargetOf(element)
  // A control sits mid-screen; a section or heading opens at its top.
  const control = target.matches(FOCUSABLE)
  target.scrollIntoView?.({ block: control ? 'center' : 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  if (!control && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: true, focusVisible: true } as FocusOptions)
  pulse(pulseTargetOf(target), color)
}

/**
 * Waits for the anchor's control to be on screen, then lands on it; after FOCUS_WAIT_MS lands on
 * the fallback (or the anchor itself) instead. Returns a function that stops waiting.
 */
export function focusSettingsTarget(anchor: string, { label, fallback, color }: { label?: string; fallback?: string; color: string }): () => void {
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const started = Date.now()
  const attempt = () => {
    if (cancelled) return
    const found = resolve(anchor, label)
    if (found?.exact && shown(found.element)) { landOn(found.element, color); return }
    // Not drawn yet (loading, a panel opening) or not there in this state: wait, then settle for
    // the fallback or the container.
    if (Date.now() - started > FOCUS_WAIT_MS) {
      const instead = (fallback && resolve(fallback)?.element) || found?.element
      if (instead && shown(instead)) landOn(instead, color)
      return
    }
    timer = setTimeout(attempt, 50)
  }
  // After this frame, so a dialog's own initial focus (or the page's) has happened first.
  timer = setTimeout(attempt, 0)
  return () => { cancelled = true; if (timer) clearTimeout(timer) }
}

/**
 * Lands on the setting the URL names, once `ready` (the page drawn). `reveal` opens whatever
 * hides it (a collapsed panel) before waiting for it.
 */
export function useFocusTarget({ ready = true, reveal }: { ready?: boolean; reveal?: (anchor: string) => void } = {}) {
  const { search, hash } = useLocation()
  const { t } = useTranslation()
  const theme = useTheme()
  const color = (theme as { tokens?: { focusRing?: string } }).tokens?.focusRing || theme.palette.primary.main
  useEffect(() => {
    if (!ready) return
    const request = readFocusRequest(search, hash)
    if (!request) return
    reveal?.(request.anchor)
    return focusSettingsTarget(request.anchor, {
      label: request.label ? t(request.label) : undefined,
      fallback: settingByAnchor(request.anchor)?.fallback,
      color,
    })
  }, [ready, search, hash]) // eslint-disable-line react-hooks/exhaustive-deps
}
