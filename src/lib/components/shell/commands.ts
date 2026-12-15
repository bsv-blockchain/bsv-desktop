/**
 * Commands for the ⌘K palette, after Raycast: every screen and action reachable by typing.
 *
 * Two kinds:
 *   - global commands (go to a page, lock the wallet, switch appearance…), registered by the shell;
 *   - page actions (Raycast's Action Panel): what the screen you're on can do, registered by that
 *     page with `usePageCommands` for as long as it is mounted, and listed first in the palette.
 *
 *   usePageCommands('activity', [
 *     { id: 'activity.refresh', title: t('…'), section: 'page', icon: RefreshIcon, shortcut: 'mod+R', perform: refresh },
 *   ], [refresh])
 *
 * Safety: nothing that approves a payment or grants a permission is ever a command.
 */
import { useEffect } from 'react'
import type { SvgIconComponent } from '@mui/icons-material'

export interface Command {
  /** stable and unique: 'go.payments', 'activity.copy-txid' */
  id: string
  title: string
  /** a second, quieter line (an app's domain, the current value of a setting) */
  subtitle?: string
  icon?: SvgIconComponent
  /** an app the command opens: its tile (icon or favicon) shows in place of `icon`, marked as opening outside */
  app?: { name: string; domain: string; iconUrl?: string }
  /** 'page' = actions for the current screen (listed first); 'navigate', 'wallet', 'apps', 'help' */
  section: 'page' | 'navigate' | 'wallet' | 'apps' | 'help'
  /** extra words the search matches (synonyms, other languages' terms are not needed) */
  keywords?: string[]
  /** shown on the right, e.g. 'mod+2', 'mod+shift+,' ('mod' = ⌘ on macOS, Ctrl elsewhere) */
  shortcut?: string
  perform: () => void
}

type Listener = () => void
const groups = new Map<string, Command[]>()
const listeners = new Set<Listener>()
let snapshot: Command[] = []

function emit() {
  snapshot = [...groups.values()].flat()
  listeners.forEach(fn => fn())
}

/** Add or replace a named group of commands. Returns a function that removes it. */
export function registerCommands(groupId: string, commands: Command[]): () => void {
  groups.set(groupId, commands)
  emit()
  return () => { if (groups.get(groupId) === commands) { groups.delete(groupId); emit() } }
}

export function getCommands(): Command[] { return snapshot }

export function subscribeCommands(fn: Listener): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** A page's actions, listed in the palette while the page is mounted. */
export function usePageCommands(groupId: string, commands: Command[], deps: unknown[]): void {
  useEffect(() => registerCommands(groupId, commands), deps) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Event a page can dispatch to open the palette (e.g. from a visible "Actions ⌘K" button). */
export const OPEN_PALETTE_EVENT = 'open-command-palette'
export const openCommandPalette = () => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))
