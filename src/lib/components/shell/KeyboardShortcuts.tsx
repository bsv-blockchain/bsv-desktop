/**
 * Keyboard shortcuts for the dashboard, and the sheet that lists them (Cmd/Ctrl+/ or
 * Help → Keyboard shortcuts). See shortcuts.ts for the keys and the rules.
 *
 * Two ways in, one set of rules: a key press in the window, and the native menu's items
 * (over IPC). A press this handles is preventDefault'ed, so its menu accelerator doesn't
 * fire too; a press it skips (typing, or a sheet is open) reaches the menu, which is told
 * it came from the keyboard and is skipped by the same rules.
 *
 * Cmd/Ctrl+K is the exception: it toggles the command palette even from a text field, and
 * the palette itself decides whether it can open (CommandPalette.tsx).
 *
 * Cmd/Ctrl+L locks the wallet, also from a text field, but never over a sheet or dialog. It asks
 * the wallet menu to lock (LOCK_WALLET_EVENT), the same lock as its button and the palette's.
 *
 * Esc goes back one level on nested pages (routes.ts), Raycast's pop to root: only when no
 * sheet, dialog, menu or the palette is open, and not while typing in a field (the page uses
 * Esc there, e.g. to clear its search).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Box, Button, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import BottomSheet from '../BottomSheet'
import { Kbd } from './Kbd'
import { parentRoute } from './routes'
import { LOCK_WALLET_EVENT, shouldRunOverOverlay, type LockWalletDetail } from './autoLock'
import { TOGGLE_SIDEBAR_EVENT } from '../../navigation/sidebarState'
import { COMMAND_PATHS, MORE_SHORTCUTS, RUNS_WHILE_TYPING, SHORTCUTS, SHOW_SHORTCUTS_EVENT, TOGGLE_PALETTE_EVENT, WALLET_REFRESH_EVENT, formatShortcut, hasOpenOverlay, isBackKey, isMacPlatform, isTypingTarget, matchShortcut, modifierSymbol, type AppCommand } from './shortcuts'

type CommandBridge = { onCommand: (callback: (payload: { command: AppCommand; viaAccelerator?: boolean; fromTray?: boolean }) => void) => () => void }
const bridge = (): CommandBridge | undefined => (typeof window === 'undefined' ? undefined : (window.electronAPI as unknown as { appCommands?: CommandBridge } | undefined)?.appCommands)

export default function KeyboardShortcuts() {
  const { t } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const mac = isMacPlatform()
  const pathname = useRef(location.pathname)
  pathname.current = location.pathname
  /** The last command run from a key press, so a menu accelerator for the same press is not run twice. */
  const lastKey = useRef<{ command: AppCommand; at: number } | null>(null)

  const run = useCallback((command: AppCommand, viaAccelerator = false) => {
    const path = COMMAND_PATHS[command]
    if (path) {
      // Already there (Settings' own subpages count as elsewhere): nothing to do.
      // Pay and Get paid carry their tab in the query, so it counts too.
      const here = path.includes('?') ? `${history.location.pathname}${history.location.search}` : pathname.current
      if (here !== path) history.push(path)
    } else if (command === 'refresh') {
      window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT, { detail: { path: pathname.current } }))
    } else if (command === 'toggle-sidebar') {
      window.dispatchEvent(new Event(TOGGLE_SIDEBAR_EVENT))
    } else if (command === 'shortcuts') {
      setOpen(true)
    } else if (command === 'lock') {
      window.dispatchEvent(new CustomEvent<LockWalletDetail>(LOCK_WALLET_EVENT, { detail: {} }))
    } else if (command === 'palette') {
      window.dispatchEvent(new CustomEvent(TOGGLE_PALETTE_EVENT, { detail: { viaAccelerator } }))
    }
  }, [history])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      if (isBackKey(event)) {
        const parent = parentRoute(pathname.current)
        // Not from the toasts either: there Esc collapses the stack (Sonner).
        if (!parent || isTypingTarget(event.target) || hasOpenOverlay() || (event.target as Element | null)?.closest?.('[data-sonner-toaster]')) return
        event.preventDefault()
        history.push(parent)
        return
      }
      const command = matchShortcut(event, mac)
      if (!command) return
      // The palette opens from anywhere; whether it can (no other sheet open) is its call.
      if (command !== 'palette' && ((!RUNS_WHILE_TYPING.has(command) && isTypingTarget(event.target)) || hasOpenOverlay())) return
      event.preventDefault()
      lastKey.current = { command, at: Date.now() }
      run(command)
    }
    // From the palette's "Keyboard shortcuts" command (the palette is closing as this opens).
    const showSheet = () => setOpen(true)
    window.addEventListener(SHOW_SHORTCUTS_EVENT, showSheet)
    window.addEventListener('keydown', onKeyDown)
    const unsubscribe = bridge()?.onCommand(({ command, viaAccelerator, fromTray }) => {
      // Lock from the tray, the Dock or a taskbar task: the person asked from outside the window,
      // which may be hidden with a sheet still open. It locks whatever is on screen.
      if (shouldRunOverOverlay(command, fromTray)) { run(command); return }
      // A press already handled above, or one the rules skip while typing.
      if (viaAccelerator && lastKey.current?.command === command && Date.now() - lastKey.current.at < 500) return
      if (command === 'palette') { run(command, viaAccelerator); return }
      if (viaAccelerator && !RUNS_WHILE_TYPING.has(command) && isTypingTarget(document.activeElement)) return
      // Never on top of a sheet or dialog, by key or by mouse.
      if (hasOpenOverlay()) return
      run(command)
    })
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener(SHOW_SHORTCUTS_EVENT, showSheet); unsubscribe?.() }
  }, [mac, run, history])

  /** 'mod+K' or 'esc' as chips; ⌘ is read as "Command". */
  const keys = (shortcut: string) => (
    <Box component="span" sx={{ display: 'inline-flex', gap: 0.5, flexShrink: 0 }}>
      {formatShortcut(shortcut, mac).map((key, index) => key === modifierSymbol(mac) && mac
        ? <Kbd key={index} sx={chip}><Box component="span" aria-hidden="true">{key}</Box><Box component="span" sx={visuallyHidden}>{t('shortcuts_key_command')}</Box></Kbd>
        : <Kbd key={index} sx={chip}>{key}</Kbd>)}
    </Box>
  )
  const rows = [
    ...SHORTCUTS.map(({ command, labelKey, key }) => ({ id: command, labelKey, keys: `mod+${key}` })),
    ...MORE_SHORTCUTS,
  ]

  return (
    <BottomSheet
      open={open}
      onClose={() => setOpen(false)}
      width="xs"
      title={t('shortcuts_title')}
      description={t('shortcuts_description')}
      actions={<Button variant="contained" onClick={() => setOpen(false)}>{t('shortcuts_done')}</Button>}
    >
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map(({ id, labelKey, keys: shortcut }, index) => (
          <Box key={id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, py: 1.25, borderTop: index ? '1px solid' : 'none', borderColor: theme => theme.tokens.hairline }}>
            <Typography component="dt" variant="body2">{t(labelKey)}</Typography>
            <Box component="dd" sx={{ m: 0 }}>{keys(shortcut)}</Box>
          </Box>
        ))}
      </Box>
    </BottomSheet>
  )
}

/** The sheet's chips: a little larger than the inline hints, in primary ink. */
const chip = { minWidth: 28, height: 'auto', py: 0.25, color: 'text.primary' } as const
