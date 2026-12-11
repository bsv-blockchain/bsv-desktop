/**
 * App-wide keyboard shortcuts, the desktop version of BSV Browser's key commands.
 * Cmd on macOS, Ctrl elsewhere; every one needs the modifier (WCAG 2.1.4), and none
 * clashes with the editing keys (cut, copy, paste, undo, select all, find).
 *
 * The same commands come from the native app menu (electron/appMenu.ts) over IPC, so
 * each one is also reachable without the keyboard.
 */

export type AppCommand = 'go-wallet' | 'go-payments' | 'go-messages' | 'go-contacts' | 'go-activity' | 'go-apps' | 'go-collectibles' | 'go-settings' | 'open-settings' | 'refresh' | 'shortcuts' | 'palette' | 'lock' | 'new-payment' | 'request-payment' | 'toggle-sidebar'

/** Pages listen for this to reload their data (Cmd/Ctrl+R, or View → Refresh). */
export const WALLET_REFRESH_EVENT = 'wallet-refresh'

export const COMMAND_PATHS: Partial<Record<AppCommand, string>> = {
  'go-wallet': '/dashboard',
  'go-payments': '/dashboard/payments',
  'go-messages': '/dashboard/messages',
  'go-contacts': '/dashboard/contacts',
  'go-activity': '/dashboard/activity',
  'go-apps': '/dashboard/apps',
  'go-collectibles': '/dashboard/collectibles',
  'go-settings': '/dashboard/settings',
  'open-settings': '/dashboard/settings',
  // Both only open the form: every payment is still reviewed before it is sent.
  'new-payment': '/dashboard/payments?tab=send',
  'request-payment': '/dashboard/payments?tab=receive',
}

/**
 * Commands that run while typing in a field: deliberate, modified presses that no field uses for
 * editing (⌘1–⌘7 to go to a page, ⌘N / ⇧⌘N for Pay and Get paid, ⌘K, ⌘L), so a search box with
 * the cursor in it doesn't swallow them. Refresh (⌘R) and the shortcuts sheet stay out. The
 * palette also opens over a sheet (it decides itself); nothing else does.
 */
export const RUNS_WHILE_TYPING: ReadonlySet<AppCommand> = new Set<AppCommand>([
  'palette', 'lock', 'new-payment', 'request-payment',
  'go-wallet', 'go-payments', 'go-messages', 'go-contacts', 'go-activity', 'go-apps', 'go-collectibles', 'go-settings',
])

/** Opens the keyboard shortcuts sheet (the palette's "Keyboard shortcuts" command). */
export const SHOW_SHORTCUTS_EVENT = 'show-keyboard-shortcuts'

/**
 * Toggles the command palette (Cmd/Ctrl+K, or View → Command palette…). `detail.viaAccelerator`
 * when the native menu's accelerator sent it, so a press the window already handled isn't run twice.
 */
export const TOGGLE_PALETTE_EVENT = 'toggle-command-palette'

/** What the sheet lists, in order: the command, its label key and the key after the modifier. */
export const SHORTCUTS: { command: AppCommand; labelKey: string; key: string }[] = [
  { command: 'go-wallet', labelKey: 'shortcuts_go_wallet', key: '1' },
  { command: 'go-payments', labelKey: 'shortcuts_go_payments', key: '2' },
  { command: 'go-messages', labelKey: 'shortcuts_go_messages', key: '3' },
  { command: 'go-contacts', labelKey: 'shortcuts_go_contacts', key: '4' },
  { command: 'go-activity', labelKey: 'shortcuts_go_activity', key: '5' },
  { command: 'go-apps', labelKey: 'shortcuts_go_apps', key: '6' },
  { command: 'go-collectibles', labelKey: 'collect_go', key: '7' },
  { command: 'go-settings', labelKey: 'shortcuts_go_settings', key: '8' },
  { command: 'open-settings', labelKey: 'shortcuts_open_settings', key: ',' },
  { command: 'new-payment', labelKey: 'shortcuts_new_payment', key: 'N' },
  { command: 'request-payment', labelKey: 'shortcuts_request_payment', key: 'shift+N' },
  { command: 'refresh', labelKey: 'shortcuts_refresh', key: 'R' },
  { command: 'toggle-sidebar', labelKey: 'shortcuts_toggle_sidebar', key: 'B' },
  { command: 'lock', labelKey: 'cmd_lock', key: 'L' },
  { command: 'shortcuts', labelKey: 'shortcuts_show', key: '/' },
]

/**
 * Also in the sheet, after SHORTCUTS: the palette and Esc (which goes back from a nested page).
 * `keys` uses the format of formatShortcut().
 */
export const MORE_SHORTCUTS: { id: string; labelKey: string; keys: string }[] = [
  { id: 'palette', labelKey: 'shortcuts_palette', keys: 'mod+K' },
  { id: 'back', labelKey: 'shortcuts_go_back', keys: 'esc' },
]

export interface KeyLike {
  key: string
  code?: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

export function isMacPlatform(platform: string = typeof navigator === 'undefined' ? '' : (navigator.platform || navigator.userAgent || '')): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform)
}

/** The command a key press asks for, or null. Digits match by position, so they work on any layout. */
export function matchShortcut(event: KeyLike, mac: boolean): AppCommand | null {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!modifier || event.altKey) return null
  const digit = /^(?:Digit|Numpad)([1-8])$/.exec(event.code || '')?.[1] ?? (/^[1-8]$/.test(event.key) && !event.shiftKey ? event.key : null)
  if (digit) return (['go-wallet', 'go-payments', 'go-messages', 'go-contacts', 'go-activity', 'go-apps', 'go-collectibles', 'go-settings'] as const)[Number(digit) - 1]
  // Shift is allowed for "/" (it needs Shift on many layouts); the others take no Shift,
  // so Shift+Cmd+R (force reload) and Shift+Cmd+, keep their own meanings.
  if (event.key === '/' || (event.key === '?' && event.code === 'Slash')) return 'shortcuts'
  // N by letter, or by position on layouts without Latin letters: Pay, and with Shift, Get paid.
  if (event.key.toLowerCase() === 'n' || (event.code === 'KeyN' && !/^[a-z]$/i.test(event.key))) return event.shiftKey ? 'request-payment' : 'new-payment'
  if (event.shiftKey) return null
  if (event.key === ',') return 'open-settings'
  if (event.key.toLowerCase() === 'r') return 'refresh'
  // B as K below: by letter, or by position on layouts without Latin letters.
  if (event.key.toLowerCase() === 'b' || (event.code === 'KeyB' && !/^[a-z]$/i.test(event.key))) return 'toggle-sidebar'
  // L as K below: by letter, or by position on layouts without Latin letters.
  if (event.key.toLowerCase() === 'l' || (event.code === 'KeyL' && !/^[a-z]$/i.test(event.key))) return 'lock'
  // K by letter; by position only on layouts without Latin letters (Cyrillic, Greek…).
  if (event.key.toLowerCase() === 'k' || (event.code === 'KeyK' && !/^[a-z]$/i.test(event.key))) return 'palette'
  return null
}

/**
 * Switching wallet profiles, after 1Password and Raycast accounts: the first nine profiles, in list
 * order. ⌘1–⌘7 (Ctrl+1–7 off macOS) already go to pages, so profiles take another modifier:
 *   - macOS: Control+digit (⌃1–⌃9);
 *   - Windows and Linux: Alt+digit, because Ctrl+digit is the pages' shortcut there and Ctrl+Alt is
 *     AltGr on many European layouts, where it types characters (@, {, [).
 * Digits match by position (Digit1–Digit9 only: Alt with the number pad types Alt codes on Windows).
 */
export const PROFILE_SHORTCUT_COUNT = 9

/** The shortcut for the profile at `index` (0-based) in the list, or undefined after the ninth. */
export function profileShortcut(index: number, mac: boolean): string | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= PROFILE_SHORTCUT_COUNT) return undefined
  return `${mac ? 'ctrl' : 'alt'}+${index + 1}`
}

/** The profile position (0-based) a key press asks for, or null. */
export function matchProfileShortcut(event: KeyLike, mac: boolean): number | null {
  const modifier = mac
    ? event.ctrlKey && !event.metaKey && !event.altKey
    : event.altKey && !event.ctrlKey && !event.metaKey
  if (!modifier || event.shiftKey) return null
  const digit = /^Digit([1-9])$/.exec(event.code || '')?.[1] ?? (!event.code && /^[1-9]$/.test(event.key) ? event.key : null)
  return digit ? Number(digit) - 1 : null
}

/** Esc on its own: the "go back one level" key (KeyboardShortcuts.tsx decides when it applies). */
export function isBackKey(event: KeyLike): boolean {
  return event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
}

/** Cmd+Enter on macOS, Ctrl+Enter elsewhere: submit the open sheet's form (useSubmitShortcut). */
export function isSubmitShortcut(event: KeyLike, mac: boolean): boolean {
  const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return modifier && !event.altKey && !event.shiftKey && (event.key === 'Enter' || event.code === 'NumpadEnter')
}

/** Typing in a field: text inputs, text areas, selects and editable content. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as (HTMLElement & { type?: string }) | null
  if (!el || typeof el.tagName !== 'string') return false
  if (el.isContentEditable) return true
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea' || tag === 'select') return true
  if (tag !== 'input') return false
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes((el.type || 'text').toLowerCase())
}

/** A sheet, dialog, menu or popover is open: shortcuts wait until it closes. */
export function hasOpenOverlay(doc: Pick<Document, 'querySelector'> = document): boolean {
  return !!doc.querySelector('.MuiModal-root:not(.MuiModal-hidden), [role="dialog"], [role="alertdialog"], [aria-modal="true"]')
}

/** "⌘" or "Ctrl" for the platform, and how a shortcut reads in the sheet and the menu. */
export function modifierSymbol(mac: boolean): string {
  return mac ? '⌘' : 'Ctrl'
}

/**
 * The keys of a shortcut as shown in kbd chips: 'mod+shift+,' → ['⌘', '⇧', ','] on macOS,
 * ['Ctrl', 'Shift', ','] elsewhere. 'ctrl' is the Control key on every platform (⌃ on macOS).
 * 'esc' → ['esc'].
 */
export function formatShortcut(shortcut: string, mac: boolean): string[] {
  return shortcut.split('+').filter(Boolean).map(part => {
    const lower = part.toLowerCase()
    if (lower === 'mod') return modifierSymbol(mac)
    if (lower === 'ctrl') return mac ? '⌃' : 'Ctrl'
    if (lower === 'shift') return mac ? '⇧' : 'Shift'
    if (lower === 'alt') return mac ? '⌥' : 'Alt'
    if (lower === 'esc' || lower === 'escape') return 'esc'
    if (lower === 'enter') return '↵'
    return part.length === 1 ? part.toUpperCase() : part
  })
}

/**
 * The same shortcut for aria-keyshortcuts ('mod+2' → 'Meta+2' on macOS, 'Control+2' elsewhere),
 * so assistive tech can announce it without the hint being part of the accessible name.
 */
export function ariaKeyShortcuts(shortcut: string, mac: boolean): string {
  return shortcut.split('+').filter(Boolean).map(part => {
    const lower = part.toLowerCase()
    if (lower === 'mod') return mac ? 'Meta' : 'Control'
    if (lower === 'ctrl') return 'Control'
    if (lower === 'shift') return 'Shift'
    if (lower === 'alt') return 'Alt'
    if (lower === 'esc' || lower === 'escape') return 'Escape'
    if (lower === 'enter') return 'Enter'
    return part.length === 1 ? part.toUpperCase() : part
  }).join('+')
}
