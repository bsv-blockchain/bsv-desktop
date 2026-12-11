/**
 * Keyboard-navigable lists and grids, after Raycast: one Tab stop per list (a roving tabindex),
 * Up and Down (and Left and Right in a grid) move between rows, Home and End jump to the ends,
 * and Enter or Space runs the row's primary action. Tab always leaves the list, so it never traps.
 *
 *   const roving = useRovingList(rows.length)
 *   <Box {...roving.containerProps} sx={ROVING_LIST_SX}>
 *     {rows.map((row, i) => <Box {...roving.itemProps(i)} sx={ROVING_ROW_SX}>…</Box>)}
 *   </Box>
 *
 * Rows that are buttons or links handle Enter and Space themselves. Other rows run `onActivate`,
 * or click their first button or link. Arrow keys only move when focus is on a row itself (or a
 * plain button or link inside it), so sliders, menus and text fields keep their own keys.
 *
 * `manageInner`: for rows that hold their own controls (cards). The controls inside every row
 * but the active one leave the Tab order, so the list stays a single Tab stop plus the active
 * row's own controls.
 */
import { useCallback, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import type { Theme } from '@mui/material/styles'
import { isTypingTarget } from '../../components/shell/shortcuts'

export const ROVING_ATTR = 'data-roving-index'
const INNER_ATTR = 'data-roving-inner'
const INNER_FOCUSABLE = `a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [${INNER_ATTR}]`

/**
 * Where a key moves the active row, or null when the key isn't a move (or there's nowhere to go).
 * `columns` > 1 is a grid laid out in rows of that many cells.
 */
export function nextRovingIndex(key: string, index: number, count: number, columns = 1): number | null {
  if (count <= 0) return null
  const cols = Math.max(1, Math.floor(columns))
  const at = Math.min(Math.max(index, 0), count - 1)
  let next: number
  switch (key) {
    case 'ArrowDown': next = at + cols; break
    case 'ArrowUp': next = at - cols; break
    case 'ArrowRight': if (cols === 1) return null; next = at + 1; break
    case 'ArrowLeft': if (cols === 1) return null; next = at - 1; break
    case 'Home': next = 0; break
    case 'End': next = count - 1; break
    default: return null
  }
  // Down from a short last row lands on the last cell, as a grid's last row is usually partial.
  if (key === 'ArrowDown' && next >= count && cols > 1 && Math.floor(at / cols) < Math.floor((count - 1) / cols)) next = count - 1
  if (next < 0 || next >= count) return null
  return next
}

/** How many cells sit in the grid's first row, from the cells' top offsets in order. */
export function columnsFromTops(tops: number[]): number {
  if (!tops.length) return 1
  let columns = 1
  while (columns < tops.length && Math.abs(tops[columns] - tops[0]) < 2) columns++
  return columns
}

/** The key starts or moves within the list: arrows, Home, End, Enter or Space, with no modifier. */
export function isRovingKey(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false
  return ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)
}

/** Raycast's single highlight: hover and keyboard focus look the same, with the focus ring kept. */
export const ROVING_ROW_SX = {
  '&:hover, &:focus-visible': { bgcolor: 'action.hover' },
  '&:focus-visible': { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: -2 },
} as const

/** While the keyboard is moving through the list, the pointer's row doesn't light up too. */
export const ROVING_LIST_SX = {
  [`&:has([${ROVING_ATTR}]:focus-visible) [${ROVING_ATTR}]:hover:not(:focus-visible)`]: { bgcolor: 'transparent' },
} as const

export interface RovingOptions {
  /** move in two dimensions, following the grid's columns as laid out */
  grid?: boolean
  /** take the controls of inactive rows out of the Tab order (rows that hold their own controls) */
  manageInner?: boolean
  /** Enter or Space on a row that isn't itself a button or link */
  onActivate?: (index: number, element: HTMLElement) => void
}

export function useRovingList(count: number, options: RovingOptions = {}) {
  const [stored, setActive] = useState(0)
  const active = count > 0 ? Math.min(stored, count - 1) : 0
  const container = useRef<HTMLElement | null>(null)
  const latest = useRef(options)
  latest.current = options

  const itemAt = (index: number) => container.current?.querySelector<HTMLElement>(`[${ROVING_ATTR}="${index}"]`) ?? null

  const focusIndex = useCallback((index: number) => {
    const element = container.current?.querySelector<HTMLElement>(`[${ROVING_ATTR}="${index}"]`)
    if (!element) return false
    setActive(index)
    element.focus()
    element.scrollIntoView?.({ block: 'nearest' })
    return true
  }, [])

  /** Moves focus into the list, at its active row (from a search field, say). */
  const focusActive = useCallback(() => {
    const element = container.current?.querySelector<HTMLElement>(`[${ROVING_ATTR}][tabindex="0"]`) ?? container.current?.querySelector<HTMLElement>(`[${ROVING_ATTR}]`)
    if (!element) return false
    element.focus()
    element.scrollIntoView?.({ block: 'nearest' })
    return true
  }, [])

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || !isRovingKey(event) || isTypingTarget(event.target)) return
    const target = event.target as HTMLElement
    const item = target.closest<HTMLElement>(`[${ROVING_ATTR}]`)
    if (!item || !container.current?.contains(item)) return
    const index = Number(item.getAttribute(ROVING_ATTR))
    const onRow = target === item
    if (event.key === 'Enter' || event.key === ' ') {
      // Buttons and links answer Enter and Space themselves.
      if (!onRow || item.tagName === 'BUTTON' || item.tagName === 'A') return
      event.preventDefault()
      const { onActivate } = latest.current
      if (onActivate) onActivate(index, item)
      else item.querySelector<HTMLElement>('a[href], button:not([disabled]), [role="button"]')?.click()
      return
    }
    // Inside a row, only plain buttons and links give their arrow keys to the list.
    if (!onRow && !(target.tagName === 'BUTTON' || target.tagName === 'A') ) return
    // (A row's own role, such as listitem, doesn't stop it moving; a menu or slider inside one keeps its keys.)
    if (!onRow && target.getAttribute('role') && !['button', 'link'].includes(target.getAttribute('role')!)) return
    const items = Array.from(container.current.querySelectorAll<HTMLElement>(`[${ROVING_ATTR}]`))
    const columns = latest.current.grid ? columnsFromTops(items.map(element => element.offsetTop)) : 1
    const next = nextRovingIndex(event.key, index, items.length, columns)
    if (next === null) return
    event.preventDefault()
    focusIndex(next)
  }, [focusIndex])

  const containerRef = useCallback((element: HTMLElement | null) => { container.current = element }, [])

  // Controls inside inactive rows leave the Tab order; the active row's come back.
  useLayoutEffect(() => {
    if (!latest.current.manageInner || !container.current) return
    container.current.querySelectorAll<HTMLElement>(`[${ROVING_ATTR}]`).forEach(item => {
      const isActive = Number(item.getAttribute(ROVING_ATTR)) === active
      item.querySelectorAll<HTMLElement>(INNER_FOCUSABLE).forEach(element => {
        if (!isActive) {
          if (!element.hasAttribute(INNER_ATTR)) element.setAttribute(INNER_ATTR, element.getAttribute('tabindex') ?? '')
          element.setAttribute('tabindex', '-1')
        } else if (element.hasAttribute(INNER_ATTR)) {
          const before = element.getAttribute(INNER_ATTR)
          if (before) element.setAttribute('tabindex', before)
          else element.removeAttribute('tabindex')
          element.removeAttribute(INNER_ATTR)
        }
      })
    })
  })

  const itemProps = useCallback((index: number) => ({
    [ROVING_ATTR]: index,
    tabIndex: index === active ? 0 : -1,
    // Clicking or tabbing into a row (or one of its controls) makes it the list's Tab stop.
    onFocus: (_event: FocusEvent<HTMLElement>) => setActive(index),
  }), [active])

  return {
    active,
    setActive,
    focusIndex,
    focusActive,
    /** the row that is active, if it is drawn */
    activeElement: () => itemAt(active),
    containerProps: { ref: containerRef, onKeyDown },
    itemProps,
  }
}
