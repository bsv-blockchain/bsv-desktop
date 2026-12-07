/**
 * The command palette (Cmd/Ctrl+K), after Raycast: type to find any page, setting or action
 * and run it with Enter.
 *
 *   - Opens from Cmd/Ctrl+K, View → Command palette…, the header's "Search or jump to…" field,
 *     or OPEN_PALETTE_EVENT. Cmd/Ctrl+K again closes it. It never opens over another sheet.
 *   - Lists this page's actions first (usePageCommands, section 'page'), under the page's name;
 *     with no query, recently run commands come first.
 *   - Up/Down move (wrapping), Enter runs and closes, Esc clears the query and then closes,
 *     hovering a row selects it.
 *
 * Accessibility: the combobox pattern (WCAG 4.1.2). The input is a combobox that owns a listbox
 * of options in labelled groups, the selected option is its aria-activedescendant, and the
 * number of results is announced politely. Shortcut hints are hidden; options carry
 * aria-keyshortcuts instead.
 *
 * Safety: no command approves a payment or grants a permission (see commands.ts).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Box, ButtonBase, Dialog, InputBase, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import WalletCheckDialog from '../WalletCheckDialog'
import { SearchIcon } from '../icons'
import { toast } from '../../utils/toast'
import { OPEN_PALETTE_EVENT, getCommands, openCommandPalette, subscribeCommands, type Command } from './commands'
import { dedupeCommands, groupCommands, loadRecent, rememberRecent, type GroupId } from './paletteSearch'
import { pageNameKey } from './routes'
import { TOGGLE_PALETTE_EVENT, ariaKeyShortcuts, hasOpenOverlay, isMacPlatform, matchShortcut } from './shortcuts'
import { Kbd, ShortcutKeys } from './Kbd'
import { useGlobalCommands } from './useGlobalCommands'

const PALETTE_ATTR = 'data-command-palette'

/** A sheet, dialog or menu other than the palette is open. */
function otherOverlayOpen(): boolean {
  return hasOpenOverlay({
    querySelector: (selector: string) => [...document.querySelectorAll(selector)].find(el => !el.closest(`[${PALETTE_ATTR}]`)) ?? null,
  } as Pick<Document, 'querySelector'>)
}

export default function CommandPalette() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const baseId = useId()
  const listId = `${baseId}-list`
  const mac = isMacPlatform()

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<string[]>([])
  const [checkOpen, setCheckOpen] = useState(false)
  useGlobalCommands({ onTroubleshoot: () => setCheckOpen(true) })

  const registered = useSyncExternalStore(subscribeCommands, getCommands)
  const commands = useMemo(() => dedupeCommands(registered), [registered])
  const groups = useMemo(() => (open ? groupCommands(commands, query, recent) : []), [open, commands, query, recent])
  const flat = useMemo(() => groups.flatMap(group => group.commands), [groups])
  const selected = flat.length ? Math.min(active, flat.length - 1) : -1

  const openRef = useRef(false)
  openRef.current = open
  /** Where focus was before opening, to put it back if a command doesn't move it. */
  const returnFocus = useRef<HTMLElement | null>(null)
  const openedAt = useRef('')
  /** When Cmd/Ctrl+K last closed it from inside, so the menu accelerator for that press is ignored. */
  const lastKeyClose = useRef(0)

  const show = useCallback(() => {
    if (openRef.current || otherOverlayOpen()) return
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    openedAt.current = window.location.hash
    setQuery('')
    setActive(0)
    setRecent(loadRecent())
    setOpen(true)
  }, [])
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    const onToggle = (event: Event) => {
      const viaAccelerator = !!(event as CustomEvent<{ viaAccelerator?: boolean }>).detail?.viaAccelerator
      if (viaAccelerator && Date.now() - lastKeyClose.current < 500) return
      if (openRef.current) close()
      else show()
    }
    window.addEventListener(OPEN_PALETTE_EVENT, show)
    window.addEventListener(TOGGLE_PALETTE_EVENT, onToggle)
    return () => { window.removeEventListener(OPEN_PALETTE_EVENT, show); window.removeEventListener(TOGGLE_PALETTE_EVENT, onToggle) }
  }, [show, close])

  // Keep the selected row in view.
  useEffect(() => {
    if (selected < 0) return
    document.getElementById(`${baseId}-opt-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected, baseId, open])

  const run = (command: Command) => {
    setRecent(rememberRecent(command.id))
    // Focus leaves the palette now, so a page change can move it to the new page's heading.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setOpen(false)
    try { command.perform() } catch (error) { toast.error((error as Error)?.message || t('palette_command_failed')) }
  }

  const onExited = () => {
    // Put focus back where it was, unless the command moved it (a new page or sheet).
    const current = document.activeElement
    const lost = !current || current === document.body || !!current.closest(`[${PALETTE_ATTR}]`)
    if (lost && openedAt.current === window.location.hash && returnFocus.current?.isConnected) returnFocus.current.focus()
    returnFocus.current = null
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (matchShortcut(event, mac) === 'palette') {
      event.preventDefault()
      lastKeyClose.current = Date.now()
      close()
      return
    }
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        if (!flat.length) return
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActive((Math.max(selected, 0) + step + flat.length) % flat.length)
        return
      }
      case 'Enter':
        event.preventDefault()
        if (selected >= 0) run(flat[selected])
        return
      case 'Escape':
        // First Esc clears the search; the next one closes (the Dialog handles that).
        if (query) { event.preventDefault(); event.stopPropagation(); setQuery(''); setActive(0) }
        return
    }
  }

  const groupLabel = (id: GroupId) => ({
    recent: t('palette_group_recent'),
    page: t(pageNameKey(pathname)),
    navigate: t('palette_group_navigate'),
    wallet: t('palette_group_wallet'),
    apps: t('palette_group_apps'),
    help: t('palette_group_help'),
  })[id]

  const announcement = !query.trim() ? '' : flat.length === 0 ? t('palette_no_results') : flat.length === 1 ? t('palette_results_one') : t('palette_results', { count: flat.length })

  let index = -1
  return <>
    <Dialog
      open={open}
      onClose={close}
      disableRestoreFocus
      maxWidth={false}
      TransitionProps={{ onExited }}
      data-command-palette=""
      PaperProps={{ 'aria-label': t('palette_title') } as object}
      sx={{
        '& .MuiDialog-container': { alignItems: 'flex-start' },
        '& .MuiDialog-paper': {
          mt: '14vh', mx: 2, width: 640, maxWidth: 'calc(100% - 32px)', maxHeight: '70vh', borderRadius: 4, overflow: 'hidden',
          bgcolor: 'background.paper', boxShadow: theme => (theme.palette.mode === 'dark' ? '0 0 0 1px rgba(255, 255, 255, 0.06), 0 24px 64px rgba(0, 0, 0, 0.6)' : '0 24px 64px rgba(0, 0, 0, 0.18)'),
          display: 'flex', flexDirection: 'column',
        },
      }}
    >
      <Box onKeyDown={onKeyDown} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 2.5, borderBottom: '1px solid', borderColor: theme => theme.tokens.hairline }}>
          <SearchIcon aria-hidden="true" sx={{ fontSize: 20, color: 'text.secondary' }} />
          <InputBase
            autoFocus
            fullWidth
            value={query}
            onChange={event => { setQuery(event.target.value); setActive(0) }}
            placeholder={t('palette_placeholder')}
            inputProps={{
              role: 'combobox',
              'aria-label': t('palette_search_label'),
              'aria-expanded': flat.length > 0,
              'aria-controls': listId,
              'aria-autocomplete': 'list',
              'aria-activedescendant': selected >= 0 ? `${baseId}-opt-${selected}` : undefined,
              autoComplete: 'off',
              spellCheck: false,
            }}
            sx={{ py: 1.75, typography: 'body1', '& input': { p: 0 } }}
          />
        </Box>

        <Box id={listId} role="listbox" aria-label={t('palette_list_label')} sx={{ overflowY: 'auto', maxHeight: 'min(440px, 52vh)', p: 1 }}>
          {groups.map(group => {
            const headingId = `${baseId}-group-${group.id}`
            return (
              <Box key={group.id} role="group" aria-labelledby={headingId} sx={{ '& + &': { mt: 1 } }}>
                <Typography id={headingId} role="presentation" variant="caption" color="text.secondary" sx={{ display: 'block', px: 1.5, pt: 1, pb: 0.5, fontWeight: 600 }}>{groupLabel(group.id)}</Typography>
                {group.commands.map(command => {
                  index++
                  const i = index
                  const isSelected = i === selected
                  const Icon = command.icon
                  return (
                    <Box
                      key={`${group.id}-${command.id}`}
                      id={`${baseId}-opt-${i}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-keyshortcuts={command.shortcut ? ariaKeyShortcuts(command.shortcut, mac) : undefined}
                      onMouseMove={() => { if (!isSelected) setActive(i) }}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => run(command)}
                      sx={{
                        display: 'flex', alignItems: 'center', gap: 1.5, px: 1.5, py: 1, minHeight: 44, borderRadius: 2, cursor: 'pointer',
                        bgcolor: isSelected ? theme => theme.tokens.fill : 'transparent',
                      }}
                    >
                      {/* The icon's tile: on the highlighted row in light mode it lifts lighter (white), as the pill tabs do. */}
                      <Box aria-hidden="true" sx={theme => ({ width: 28, height: 28, borderRadius: 1.5, flexShrink: 0, display: 'grid', placeItems: 'center', color: 'text.secondary', transition: 'background-color 120ms ease, box-shadow 120ms ease',
                        ...(isSelected && theme.palette.mode === 'light'
                          ? { bgcolor: theme.tokens.surfaceRaised, boxShadow: '0 1px 2px rgba(0, 0, 0, 0.10), 0 0 0 0.5px rgba(0, 0, 0, 0.05)' }
                          : { bgcolor: theme.tokens.fillSecondary }) })}>
                        {Icon && <Icon sx={{ fontSize: 17 }} />}
                      </Box>
                      <Box sx={{ minWidth: 0, flex: 1, display: 'flex', alignItems: 'baseline', gap: 1 }}>
                        <Typography variant="body2" noWrap sx={{ fontWeight: 500, color: 'text.primary' }}>{command.title}</Typography>
                        {command.subtitle && <Typography variant="caption" noWrap color="text.secondary" sx={{ minWidth: 0 }}>
                          <Box component="span" sx={visuallyHidden}>, </Box>{command.subtitle}
                        </Typography>}
                      </Box>
                      {command.shortcut && <ShortcutKeys shortcut={command.shortcut} />}
                    </Box>
                  )
                })}
              </Box>
            )
          })}
          {open && !flat.length && <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 3, textAlign: 'center' }}>{t('palette_no_results')}</Typography>}
        </Box>

        <Box aria-hidden="true" sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 2.5, px: 2, py: 1, borderTop: '1px solid', borderColor: theme => theme.tokens.hairline, typography: 'caption', color: 'text.secondary' }}>
          <Hint keys={['↵']} label={t('palette_hint_open')} />
          <Hint keys={['↑', '↓']} label={t('palette_hint_move')} />
          <Hint keys={['esc']} label={t('palette_hint_close')} />
        </Box>
        <Box role="status" aria-live="polite" sx={visuallyHidden}>{open ? announcement : ''}</Box>
      </Box>
    </Dialog>
    <WalletCheckDialog open={checkOpen} onClose={() => setCheckOpen(false)} />
  </>
}

function Hint({ keys, label }: { keys: string[]; label: string }) {
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
    <Box component="span" sx={{ display: 'inline-flex', gap: 0.5 }}>{keys.map(key => <Kbd key={key}>{key}</Kbd>)}</Box>{label}
  </Box>
}

/**
 * The header's way in, for anyone not using the keyboard: a quiet search-style field reading
 * "Search or jump to…" with the shortcut beside it.
 */
export function CommandPaletteButton({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const mac = isMacPlatform()
  return (
    <ButtonBase
      onClick={openCommandPalette}
      aria-haspopup="dialog"
      aria-keyshortcuts={ariaKeyShortcuts('mod+K', mac)}
      sx={{
        display: 'flex', alignItems: 'center', gap: 1, justifyContent: 'flex-start',
        width: compact ? 'auto' : { sm: 220, md: 280 }, minHeight: 36, px: 1.5, borderRadius: 2.5,
        color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary,
        typography: 'body2',
        '&:hover': { bgcolor: theme => theme.tokens.fillSecondary },
        '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 },
      }}
    >
      <SearchIcon aria-hidden="true" sx={{ fontSize: 17 }} />
      <Box component="span" sx={compact ? visuallyHidden : { flex: 1, textAlign: 'left', whiteSpace: 'nowrap', letterSpacing: '0.02em' /* the system font tightens itself at this size; placeholder-style text reads better a hair looser */ }}>{t('palette_open')}</Box>
      {!compact && <ShortcutKeys shortcut="mod+K" />}
    </ButtonBase>
  )
}
