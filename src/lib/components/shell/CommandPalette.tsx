/**
 * The command palette (Cmd/Ctrl+K), after Raycast: type to find any page, setting or action
 * and run it with Enter, or a contact, an app or a recent transaction (paletteContent.ts).
 *
 *   - Opens from Cmd/Ctrl+K, View → Command palette…, the header's "Search or jump to…" field,
 *     or OPEN_PALETTE_EVENT. Cmd/Ctrl+K again closes it. It never opens over another sheet.
 *   - Lists this page's actions first (usePageCommands, section 'page'), under the page's name;
 *     with no query, recently run commands come first.
 *   - Once something is typed, Contacts, Apps and Activity follow the commands, at most five
 *     each and then "Show all in …". They are read only while the palette is open
 *     (PaletteContentLoader).
 *   - Up/Down move (wrapping), Enter runs and closes, Cmd/Ctrl+Enter runs the row's second action
 *     (Pay a contact, Manage an app), Esc clears the query and then closes, hovering a row selects it.
 *
 * Accessibility: the combobox pattern (WCAG 4.1.2). The input is a combobox that owns a listbox
 * of options in labelled groups, the selected option is its aria-activedescendant, and the
 * number of results is announced politely. Shortcut hints are hidden; options carry
 * aria-keyshortcuts instead.
 *
 * Safety: no command approves a payment or grants a permission (see commands.ts).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Box, ButtonBase, Dialog, InputBase, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import WalletCheckDialog from '../WalletCheckDialog'
import AppTile from '../AppTile'
import { ArrowForwardIcon, ChatbubbleOutlineIcon, LockClosedOutlineIcon, OpenOutlineIcon, PeopleOutlineIcon, PersonOutlineIcon, SearchIcon, SwapHorizontalOutlineIcon } from '../icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../icons/moneyArrows'
import { toast } from '../../utils/toast'
import { openUrl } from '../../utils/openUrl'
import ContactAvatar from '../../pages/Dashboard/Contacts/ContactAvatar'
import { OPEN_PALETTE_EVENT, getCommands, openCommandPalette, subscribeCommands, type Command } from './commands'
import { dedupeCommands, groupCommands, loadRecent, rememberRecent, type GroupId } from './paletteSearch'
import { excerptAround, groupContent, showAllPath, supersededCommandIds, type ContentAction, type ContentFace, type ContentItem, type ContentSection } from './paletteContent'
import PaletteContentLoader from './PaletteContentLoader'
import { WorkspaceBadge } from '../../pages/Dashboard/Messages/Rail'
import { HashIcon } from '../../pages/Dashboard/Messages/messageIcons'
import CollectibleImage from '../../pages/Dashboard/Collectibles/CollectibleImage'
import type { Collectible } from '../../pages/Dashboard/Collectibles/collectiblesModel'
import type { Chain } from '../../utils/woc'
import { pageNameKey } from './routes'
import { TOGGLE_PALETTE_EVENT, ariaKeyShortcuts, formatShortcut, hasOpenOverlay, isMacPlatform, isSubmitShortcut, matchShortcut } from './shortcuts'
import { Kbd, ShortcutKeys } from './Kbd'
import { useGlobalCommands } from './useGlobalCommands'
import { useSettingsIndexCommands } from '../../pages/Dashboard/Settings/SettingsSearchResults'

const PALETTE_ATTR = 'data-command-palette'
const SECONDARY_SHORTCUT = 'mod+Enter'

/** One row of the list: a command, or something found (a contact, an app, a transaction, "Show all"). */
interface Row {
  key: string
  title: string
  subtitle?: string
  icon?: Command['icon']
  app?: Command['app']
  face?: ContentFace
  shortcut?: string
  secondary?: { title: string; run: () => void }
  run: () => void
}
interface RowGroup { id: GroupId | ContentSection; rows: Row[] }

/** A sheet, dialog or menu other than the palette is open. */
function otherOverlayOpen(): boolean {
  return hasOpenOverlay({
    querySelector: (selector: string) => [...document.querySelectorAll(selector)].find(el => !el.closest(`[${PALETTE_ATTR}]`)) ?? null,
  } as Pick<Document, 'querySelector'>)
}

export default function CommandPalette() {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const history = useHistory()
  const baseId = useId()
  const listId = `${baseId}-list`
  const mac = isMacPlatform()

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [recent, setRecent] = useState<string[]>([])
  const [checkOpen, setCheckOpen] = useState(false)
  useGlobalCommands({ onTroubleshoot: () => setCheckOpen(true) })
  // Every control on the Settings sub-pages, as "Settings: …" (only once something is typed).
  useSettingsIndexCommands()

  const registered = useSyncExternalStore(subscribeCommands, getCommands)
  const commands = useMemo(() => dedupeCommands(registered), [registered])

  // Contacts, apps and activity: read while open (PaletteContentLoader), searched once something is typed.
  const [content, setContent] = useState<{ items: ContentItem[]; loading: boolean }>({ items: [], loading: false })
  const onContent = useCallback((items: ContentItem[], loading: boolean) => setContent({ items, loading }), [])
  const sectionName = useCallback((section: ContentSection) => ({
    contacts: t('contacts_title'),
    chats: t('palx_section_chats'),
    appResults: t('a11y_page_apps'),
    collectibles: t('collect_title'),
    messageResults: t('msg_title'),
    activity: t('a11y_page_activity'),
  })[section], [t])
  const contentGroups = useMemo(() => (open ? groupContent(content.items, query, (section, text, total): ContentItem => ({
    id: `more:${section}`, section, more: true,
    title: t('palx_show_all', { section: sectionName(section) }),
    subtitle: t('palette_results', { count: total }),
    action: { type: 'route', path: showAllPath(section, text) },
    face: { kind: 'more', section },
  })) : []), [open, content.items, query, t, sectionName])
  const commandGroups = useMemo(() => {
    if (!open) return []
    // An app found under Apps is listed there once (with Manage access), not again as "Open <app>".
    const superseded = supersededCommandIds(contentGroups)
    return groupCommands(superseded.size ? commands.filter(command => !superseded.has(command.id)) : commands, query, recent)
  }, [open, commands, query, recent, contentGroups])

  const groups = useMemo<RowGroup[]>(() => [
    ...commandGroups.map(group => ({ id: group.id, rows: group.commands.map((command): Row => ({
      key: command.id, title: command.title, subtitle: command.subtitle, icon: command.icon, app: command.app, shortcut: command.shortcut, run: () => run(command),
    })) })),
    ...contentGroups.map(group => ({ id: group.id, rows: group.items.map((item): Row => ({
      // A message shows the part that matched, not just its start.
      key: item.id, title: item.section === 'messageResults' ? excerptAround(item.title, query, 90) : item.title, subtitle: item.subtitle, face: item.face,
      secondary: item.secondary ? { title: item.secondary.title, run: () => runContent(item.secondary!.action) } : undefined,
      run: () => runContent(item.action),
    })) })),
  ], [commandGroups, contentGroups]) // eslint-disable-line react-hooks/exhaustive-deps
  const flat = useMemo(() => groups.flatMap(group => group.rows), [groups])
  const selected = flat.length ? Math.min(active, flat.length - 1) : -1
  const selectedRow = selected >= 0 ? flat[selected] : undefined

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
    // What was found last time may belong to another wallet: the loader fills this again at once.
    setContent({ items: [], loading: true })
    setOpen(true)
  }, [])
  const close = useCallback(() => setOpen(false), [])
  // A page change from anywhere (the sidebar, a shortcut, Back, a link) closes it: what it found belongs to the page it was opened on.
  const { search } = useLocation()
  const routeOpenedAt = useRef('')
  useEffect(() => { if (open) routeOpenedAt.current = pathname + search }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (openRef.current && routeOpenedAt.current && routeOpenedAt.current !== pathname + search) setOpen(false) }, [pathname, search])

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

  /** A found item's action: a page in the wallet, or an app opened in the browser as Apps opens it. */
  const runContent = (action: ContentAction) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setOpen(false)
    try {
      if (action.type === 'url') void openUrl(action.url)
      else if (history.location.pathname + history.location.search !== action.path) history.push(action.path)
    } catch (error) { toast.error((error as Error)?.message || t('palette_command_failed')) }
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
        if (!selectedRow) return
        // Cmd/Ctrl+Enter: the row's second action (Pay, Manage access), when it has one.
        if (isSubmitShortcut(event, mac)) { selectedRow.secondary?.run(); return }
        selectedRow.run()
        return
      case 'Escape':
        // First Esc clears the search; the next one closes (the Dialog handles that).
        if (query) { event.preventDefault(); event.stopPropagation(); setQuery(''); setActive(0) }
        return
    }
  }

  const groupLabel = (id: GroupId | ContentSection) => ({
    recent: t('palette_group_recent'),
    page: t(pageNameKey(pathname)),
    navigate: t('palette_group_navigate'),
    wallet: t('palette_group_wallet'),
    apps: t('palette_group_apps'),
    help: t('palette_group_help'),
    contacts: sectionName('contacts'),
    chats: sectionName('chats'),
    appResults: sectionName('appResults'),
    collectibles: sectionName('collectibles'),
    messageResults: sectionName('messageResults'),
    activity: sectionName('activity'),
  })[id]

  // Still reading contacts, apps or activity, with nothing found yet: say so rather than "No results".
  const searching = !!query.trim() && content.loading
  const resultCount = flat.length - contentGroups.filter(group => group.items.some(item => item.more)).length
  const announcement = !query.trim() ? '' : resultCount === 0 ? (searching ? t('palx_searching') : t('palx_no_results')) : resultCount === 1 ? t('palette_results_one') : t('palette_results', { count: resultCount })
  const secondaryKeys = formatShortcut(SECONDARY_SHORTCUT, mac)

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
            placeholder={t('palx_placeholder')}
            inputProps={{
              role: 'combobox',
              'aria-label': t('palx_search_label'),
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

        <Box id={listId} role="listbox" aria-label={t('palx_list_label')} sx={{ overflowY: 'auto', maxHeight: 'min(440px, 52vh)', p: 1 }}>
          {groups.map(group => {
            const headingId = `${baseId}-group-${group.id}`
            return (
              <Box key={group.id} role="group" aria-labelledby={headingId} sx={{ '& + &': { mt: 1 } }}>
                <Typography id={headingId} role="presentation" variant="caption" color="text.secondary" sx={{ display: 'block', px: 1.5, pt: 1, pb: 0.5, fontWeight: 600 }}>{groupLabel(group.id)}</Typography>
                {group.rows.map(row => {
                  index++
                  const i = index
                  const isSelected = i === selected
                  const Icon = row.icon ?? (row.face ? faceIcon(row.face) : undefined)
                  const keys = [row.shortcut, row.secondary ? SECONDARY_SHORTCUT : ''].filter(Boolean).map(shortcut => ariaKeyShortcuts(shortcut!, mac)).join(' ')
                  return (
                    <Box
                      key={`${group.id}-${row.key}`}
                      id={`${baseId}-opt-${i}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-keyshortcuts={keys || undefined}
                      onMouseMove={() => { if (!isSelected) setActive(i) }}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => row.run()}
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
                        {row.app ? <AppWithOpenBadge app={row.app} />
                          : row.face?.kind === 'contact' ? <ContactAvatar contact={{ recipient: row.face.recipient, kind: row.face.contactKind, name: row.face.name, avatarURL: row.face.avatarURL }} size={24} />
                          : row.face?.kind === 'app' ? <AppTile name={row.face.name} icon={row.face.icon} domain={row.face.domain} size={24} />
                          : row.face?.kind === 'chat' && row.face.chatKind === 'workspace' ? <WorkspaceBadge id={row.face.id} name={row.face.name} icon={row.face.icon} size={24} />
                          : row.face?.kind === 'collectible' ? <Box sx={{ position: 'relative', width: 24, height: 24, borderRadius: '6px', overflow: 'hidden' }}><CollectibleImage item={row.face.item as Collectible} chain={row.face.chain as Chain} radius={6} /></Box>
                          : Icon && <Icon sx={{ fontSize: 17 }} />}
                      </Box>
                      <Box sx={{ minWidth: 0, flex: 1, display: 'flex', alignItems: 'baseline', gap: 1 }}>
                        <Typography variant="body2" noWrap sx={{ fontWeight: 500, color: 'text.primary', flexShrink: 0, maxWidth: '70%' }}>{row.title}</Typography>
                        {row.subtitle && <Typography variant="caption" noWrap color="text.secondary" sx={{ minWidth: 0 }}>
                          <Box component="span" sx={visuallyHidden}>, </Box>{row.subtitle}
                        </Typography>}
                        {row.secondary && <Box component="span" sx={visuallyHidden}>, {t(mac ? 'palx_secondary_sr_mac' : 'palx_secondary_sr', { action: row.secondary.title })}</Box>}
                      </Box>
                      {/* The second action, on the highlighted row: its name and keys, and a click target for the pointer. */}
                      {row.secondary && isSelected && <Box component="span" aria-hidden="true"
                        onClick={event => { event.stopPropagation(); row.secondary!.run() }}
                        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, flexShrink: 0, pl: 1, pr: 0.5, py: 0.25, borderRadius: 1.5, typography: 'caption', color: 'text.secondary', cursor: 'pointer', '&:hover': { color: 'text.primary' } }}>
                        {row.secondary.title}<ShortcutKeys shortcut={SECONDARY_SHORTCUT} />
                      </Box>}
                      {row.shortcut && <ShortcutKeys shortcut={row.shortcut} />}
                    </Box>
                  )
                })}
              </Box>
            )
          })}
          {open && !flat.length && <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 3, textAlign: 'center' }}>{searching ? t('palx_searching') : t('palx_no_results')}</Typography>}
        </Box>

        <Box aria-hidden="true" sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 2.5, px: 2, py: 1, borderTop: '1px solid', borderColor: theme => theme.tokens.hairline, typography: 'caption', color: 'text.secondary' }}>
          {selectedRow?.secondary && <Hint keys={secondaryKeys} label={selectedRow.secondary.title} />}
          <Hint keys={['↵']} label={t('palette_hint_open')} />
          <Hint keys={['↑', '↓']} label={t('palette_hint_move')} />
          <Hint keys={['esc']} label={t('palette_hint_close')} />
        </Box>
        <Box role="status" aria-live="polite" sx={visuallyHidden}>{open ? announcement : ''}</Box>
      </Box>
    </Dialog>
    {/* Contacts, apps and activity are read only while the palette is open. */}
    {open && <PaletteContentLoader query={query} onChange={onContent} />}
    <WalletCheckDialog open={checkOpen} onClose={() => setCheckOpen(false)} />
  </>
}

/** An app to open: its tile, with a small "opens outside" mark on the bottom-right corner. */
function AppWithOpenBadge ({ app }: { app: NonNullable<Command['app']> }) {
  return <Box sx={{ position: 'relative', width: 24, height: 24 }}>
    <AppTile name={app.name} icon={app.iconUrl} domain={app.domain} size={24} />
    <Box sx={{ position: 'absolute', right: -4, bottom: -4, width: 14, height: 14, borderRadius: '50%', display: 'grid', placeItems: 'center',
      bgcolor: theme => theme.tokens.surfaceRaised, color: 'text.primary', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }}>
      <OpenOutlineIcon sx={{ fontSize: 9 }} />
    </Box>
  </Box>
}

/** The tile's icon for a found item without a picture of its own. */
function faceIcon(face: ContentFace): Command['icon'] | undefined {
  if (face.kind === 'more') return ArrowForwardIcon
  if (face.kind === 'activity') return face.direction === 'in' ? ArrowDownLeftIcon : face.direction === 'out' ? ArrowUpRightIcon : SwapHorizontalOutlineIcon
  if (face.kind === 'message') return ChatbubbleOutlineIcon
  if (face.kind === 'chat') return face.chatKind === 'channel' ? (face.private ? LockClosedOutlineIcon : HashIcon) : face.chatKind === 'group' ? PeopleOutlineIcon : PersonOutlineIcon
  return undefined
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
        // Narrow windows: just the magnifier, no fill until hovered (like the header's other icon buttons).
        color: 'text.secondary', bgcolor: theme => compact ? 'transparent' : theme.tokens.fillTertiary,
        ...(compact ? { minWidth: 40, minHeight: 40, px: 0, justifyContent: 'center', borderRadius: '50%' } : {}),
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
