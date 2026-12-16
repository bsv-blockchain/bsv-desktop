/**
 * Apps, ordered by what people do most:
 *   1. reopen an app they use (Connected: pinned, then most recent, one click or Enter to open);
 *   2. check or take back what an app can do (Manage access on every connected app, ⌘Enter);
 *   3. find a new app (Discover: search first, category chips, Enter to open).
 * Browsing the whole directory is the rare case, so it sits behind the second tab.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link as RouterLink, useHistory, useLocation } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, IconButton, Menu, MenuItem, InputAdornment, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { Utils } from '@bsv/sdk'

import { AppCatalog as AppCatalogAPI } from 'metanet-apps'
import type { PublishedApp } from 'metanet-apps/src/types'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import AppTile from '../../components/AppTile'
import { pillTabs } from '../../components/pillTabs'
import { EmptyState } from '../../components/art/EmptyState'
import { AppsArt } from '../../components/art/AppsArt'
import { ConnectedAppsArt } from '../../components/art/ConnectedAppsArt'
import { NoMatchArt } from '../../components/art/NoMatchArt'
import { openUrl } from '../../utils/openUrl'
import { toast } from '../../utils/toast'
import { SkeletonBlock, SkeletonRegion } from '../../components/Skeleton'
import { AppsOutlineIcon, ChevronDownIcon, CopyOutlineIcon, EllipsisHorizontalIcon, GridOutlineIcon, OpenOutlineIcon, PinOutlineIcon, SearchIcon, SettingsOutlineIcon, ShieldCheckmarkOutlineIcon, RemoveCircleOutlineIcon, UnlinkOutlineIcon } from '../../components/icons'
import { usePageCommands, type Command } from '../../components/shell/commands'
import ViewHeader from '../../components/ViewHeader'
import { ariaKeyShortcuts, isMacPlatform } from '../../components/shell/shortcuts'
import { ROVING_ATTR, ROVING_LIST_SX, useRovingList } from './useRovingList'
import { expandingSearchSx, useSearchField } from './useSearchField'
import { readChoice, VIEW_KEYS, writeChoice } from './viewState'
import LoadFailed from './LoadFailed'
import { RowMenu, useRowMenu } from './RowMenu'
import { useWalletRefresh } from './useWalletRefresh'
import { copyFromCommand } from './copyCommand'
import { removeRecentApps, setRecentAppPinned, type RecentApp } from './Apps/getApps'
import CategoryFilter from './Apps/CategoryFilter'
import AppDetailsSheet from './Apps/AppDetailsSheet'
import DisconnectSheet from './Apps/DisconnectSheet'
import DisconnectAppSheet from './Apps/DisconnectAppSheet'
import { disconnectApps, originatorOf, type PermissionsRevoker } from './Apps/disconnectApps'
import { useAppAccess } from './Apps/useAppAccess'
import { useAutoPaidLast24h } from '../../components/autoPay/AutoPaySiteControl'
import KeyHints from './Apps/KeyHints'
import AppTrustBadge from '../../components/permissions/AppTrustBadge'
import { primeAppListings } from '../../components/permissions/appTrust'
import {
  ALL_CATEGORIES, APPS_TABS, categoryLabel, CONNECTED_FILTERS, countConnected, disconnectCandidates, DISCOVER_SORTS, isStale, matchesConnected, readAppsLink, spendUsage, type SpendUsage, sortDiscover, type ConnectedFilter, type DiscoverSort, isNew, newestApps, subtitleOf, appAddress, appCardShortcut, appCategories, bare, catalogCards, connectedCards, connectedDomains,
  describes, effectiveCategory, inCategory, launchableUrl, matchesSearch, relativeTime, splitPinned, type AppCard, type AppsTab,
} from './Apps/appsModel'

const GRID = { display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', xl: 'repeat(3, 1fr)' }, gap: 2.5 } as const
const tint = (amount: number) => (theme: Theme) => alpha(theme.palette.text.primary, amount)
/** A wash over a card's own surface (a translucent bgcolor would show the canvas through it). */
const wash = (amount: number) => (theme: Theme) => `linear-gradient(${alpha(theme.palette.text.primary, amount)}, ${alpha(theme.palette.text.primary, amount)})`
const focusRing = (offset: number) => ({ outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: offset })

const CARD_SX = {
  borderRadius: 4, p: 3, display: 'flex', flexDirection: 'column', gap: 1.5, minWidth: 0,
  '&:hover': { backgroundImage: wash(0.04) },
  '&:active': { backgroundImage: wash(0.08) },
  '&:focus-visible': focusRing(2),
} as const
/** While the keyboard moves through the grid, the card under the pointer stays quiet. */
const GRID_QUIET_SX = { [`&:has([${ROVING_ATTR}]:focus-visible) [${ROVING_ATTR}]:hover:not(:focus-visible)`]: { backgroundImage: 'none' } } as const
const ROW_SX = {
  display: 'flex', alignItems: 'center', columnGap: 2, rowGap: 1, flexWrap: { xs: 'wrap', sm: 'nowrap' }, px: 2, py: 1.5, borderRadius: 3,
  '&:hover': { bgcolor: tint(0.04) },
  '&:active': { bgcolor: tint(0.08) },
  '&:focus-visible': { bgcolor: tint(0.04), ...focusRing(-2) },
  // hairline between rows, inset from the left padding
  position: 'relative',
  '& + &::before': { content: '""', position: 'absolute', top: 0, left: 16, right: 16, height: '1px', bgcolor: (theme: Theme) => theme.tokens.hairline },
  // The pin button of an unpinned app shows on hover or focus (always, where there is no hover).
  '& .pin-toggle[aria-pressed="false"]': { opacity: 0 },
  '&:hover .pin-toggle, &:focus-within .pin-toggle': { opacity: 1 },
  '@media (hover: none)': { '& .pin-toggle[aria-pressed="false"]': { opacity: 1 } },
} as const
/** Open is the primary action (contained); Manage access is secondary (filled tonal). */
const OPEN_SX = { borderRadius: 999, px: 1.75, fontWeight: 600 } as const
const TONAL_SX = { borderRadius: 999, px: 1.5, fontWeight: 500, color: 'text.primary', bgcolor: tint(0.07), '&:hover': { bgcolor: tint(0.12) }, '&:active': { bgcolor: tint(0.16) } } as const
/** Tabs as a filled-tonal segmented control: no underline, the selected segment a stronger fill. */
/** A filter chip, as the category chips: tonal, the chosen one stronger and semibold. */
const filterChipSx = (on: boolean) => ({
  flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 32, px: 1.5, borderRadius: 999,
  typography: 'body2', fontWeight: on ? 600 : 500, color: on ? 'text.primary' : 'text.secondary', bgcolor: tint(on ? 0.12 : 0.04),
  '&:hover': { bgcolor: tint(on ? 0.14 : 0.07), color: 'text.primary' }, '&.Mui-focusVisible': focusRing(2),
})
const PILL_SX = { typography: 'caption', px: 1, py: 0.25, borderRadius: 999, color: 'text.secondary', bgcolor: tint(0.06) } as const
/** The spending meter's fill: quiet until the app nears its limit. No motion, so nothing to reduce. */
const meterFill = (level: SpendUsage['level']) => level === 'ok' ? 'text.secondary' : 'warning.main'

export default function AppsHub() {
  const { t, i18n } = useTranslation()
  const { recentApps: savedApps, activeProfile, chain, managers } = useContext(WalletContext)
  const recentApps = savedApps as RecentApp[]
  const profileId = activeProfile?.id ? Utils.toBase64(activeProfile.id) : ''
  const history = useHistory()
  // ?tab=connected (from the home screen's checkup) or ?filter=stale|spend|identity (from
  // Security) wins over the tab last used, kept across launches. With nothing remembered: your
  // apps if you have any, otherwise the directory.
  const [tab, setTabState] = useState<AppsTab>(() => readAppsLink(history.location.search).tab ?? readChoice(VIEW_KEYS.appsTab, APPS_TABS, recentApps.length ? 'connected' : 'discover'))
  const setTab = (next: AppsTab) => { setTabState(next); writeChoice(VIEW_KEYS.appsTab, next) }
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(ALL_CATEGORIES)
  // ?search=… (from elsewhere, e.g. Identity's "Get certified") starts the directory searched;
  // ?tab=connected&filter=stale|spend|identity opens your apps filtered. Also when the link is
  // followed while Apps is already showing.
  const routeLocation = useLocation()
  useEffect(() => {
    const asked = new URLSearchParams(routeLocation.search).get('search')
    const link = readAppsLink(routeLocation.search)
    if (!asked && !link.tab) return
    if (asked) { setTab('discover'); setSearch(asked) }
    else {
      setTab(link.tab)
      if (link.tab === 'connected') { setConnectedFilter(link.filter ?? 'all'); setSearch('') }
    }
    history.replace({ pathname: routeLocation.pathname, search: '' })
  }, [routeLocation.search]) // eslint-disable-line react-hooks/exhaustive-deps
  const [catalog, setCatalog] = useState<PublishedApp[]>([])
  const [loading, setLoading] = useState(true)
  /** the directory didn't load (the Discover tab shows it, with Try again) */
  const [loadError, setLoadError] = useState(false)
  /** an app couldn't be opened */
  const [error, setError] = useState('')
  const menu = useRowMenu<AppCard>()
  const load = useCallback(async () => {
    setLoading(true)
    // The network is given, not asked of a wallet: without it the catalog asks a default
    // WalletClient (window.CWI or a local wallet port) which this window doesn't have, and fails.
    // The Verified badges read the same directory rather than load their own.
    const network = chain === 'main' ? 'mainnet' : 'testnet'
    const pending = new AppCatalogAPI({ networkPreset: network }).findApps()
    primeAppListings(network, pending.then(apps => apps.map(({ metadata }) => ({ domain: metadata.domain, url: metadata.httpURL, publisher: metadata.publisher }))))
    try { setCatalog(await pending); setLoadError(false) }
    catch (problem) { console.warn('[Apps] Couldn\'t load the app directory:', problem); setLoadError(true) }
    finally { setLoading(false) }
  }, [chain])
  useEffect(() => { void load() }, [load])
  useWalletRefresh(load)
  // Try again swaps the error for the skeleton: focus stays on the panel rather than falling to the page.
  const panel = useRef<HTMLDivElement>(null)
  const retry = () => { panel.current?.focus(); void load() }

  const directory = useMemo(() => catalogCards(catalog), [catalog])
  const newest = useMemo(() => newestApps(directory), [directory])
  /** the app whose page is open */
  const [details, setDetails] = useState<AppCard | null>(null)
  const categories = useMemo(() => appCategories(directory), [directory])
  const activeCategory = effectiveCategory(category, categories)
  // The search says what it would look through: "Search 4 apps in Payments".
  const chosenCategory = categories.find(entry => entry.key === activeCategory)
  const searchPlaceholder = tab === 'discover' && chosenCategory ? t('apps_v2_search_in', { count: chosenCategory.count, category: chosenCategory.label }) : t('cmd_apps_search')
  const linked = useMemo(() => connectedDomains(recentApps), [recentApps])
  const isConnected = (app: AppCard) => linked.has(bare(app.domain))
  // Discover: order and "hide apps I use"; Connected: what an app may do, and stale ones. Remembered here.
  const [discoverSort, setDiscoverSortState] = useState<DiscoverSort>(() => readChoice('view.apps.sort', DISCOVER_SORTS, 'featured'))
  const setDiscoverSort = (next: DiscoverSort) => { setDiscoverSortState(next); writeChoice('view.apps.sort', next) }
  const [hideUsed, setHideUsedState] = useState(() => readChoice('view.apps.hideUsed', ['on', 'off'] as const, 'off') === 'on')
  const setHideUsed = (next: boolean) => { setHideUsedState(next); writeChoice('view.apps.hideUsed', next ? 'on' : 'off') }
  const [connectedFilter, setConnectedFilter] = useState<ConnectedFilter>(() => readAppsLink(history.location.search).filter ?? 'all')
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null)
  const connectedAll = useMemo(() => connectedCards(recentApps), [recentApps])
  const { access, loaded: accessLoaded, reload: reloadAccess } = useAppAccess(connectedAll, tab === 'connected')
  useWalletRefresh(reloadAccess)
  /** spend and identity filters wait for the first look at what apps may do */
  const waitingForAccess = tab === 'connected' && !accessLoaded && (connectedFilter === 'spend' || connectedFilter === 'identity')
  const connectedCounts = useMemo(() => countConnected(connectedAll, access), [connectedAll, access])
  const apps = useMemo<AppCard[]>(() => tab === 'connected'
    ? connectedAll.filter(app => matchesSearch(app, search) && matchesConnected(app, connectedFilter, access[bare(app.domain)]))
    : sortDiscover(directory.filter(app => inCategory(app, activeCategory) && matchesSearch(app, search) && !(hideUsed && linked.has(bare(app.domain)))), discoverSort, i18n.language),
  [directory, connectedAll, tab, search, activeCategory, connectedFilter, access, hideUsed, discoverSort, i18n.language]) // eslint-disable-line react-hooks/exhaustive-deps
  /** for a search that finds nothing among your apps: how many the directory has */
  const directoryMatches = useMemo(() => (tab === 'connected' && search.trim() ? directory.filter(app => matchesSearch(app, search)).length : 0), [directory, tab, search])
  const { pinned, recent } = splitPinned(tab === 'connected' ? apps : [])
  const sectioned = pinned.length > 0

  const launch = (app: { url?: string; domain: string }) => {
    const href = launchableUrl(app)
    if (!href) { setError(t('cmd_open_app_failed')); return }
    setError('')
    void openUrl(href)
  }
  const manageRoute = (app: AppCard) => `/dashboard/manage-app/${encodeURIComponent(app.domain)}`
  const manage = (app: AppCard) => history.push(manageRoute(app))
  /** after pinning, the app moves: focus follows it */
  const refocus = useRef<string | null>(null)
  const togglePin = async (app: AppCard) => {
    const saved = recentApps.find(entry => bare(entry.domain) === bare(app.domain))
    if (!saved || !profileId) return
    const isPinned = !saved.isPinned
    refocus.current = saved.domain
    const updated = setRecentAppPinned(profileId, saved.domain, isPinned)
    if (!updated.length) { refocus.current = null; toast.error(t('apps_v2_pin_failed')); return }
    window.dispatchEvent(new CustomEvent('recentAppsUpdated', { detail: { profileId, origin: saved.domain } }))
    toast.success(t(isPinned ? 'apps_v2_pinned_toast' : 'apps_v2_unpinned_toast', { name: app.name }))
  }

  /**
   * Disconnect unused apps: revoke everything the chosen stale apps hold (as Manage access does),
   * then drop the ones fully revoked from the list. Revocation is on chain, so no undo: the
   * sheet is the confirmation. Apps that couldn't be fully revoked stay, and say so.
   */
  const unused = useMemo(() => disconnectCandidates(connectedAll), [connectedAll])
  const [disconnecting, setDisconnecting] = useState(false)
  /** one app's Disconnect…, from its ⋯ menu */
  const [disconnectOne, setDisconnectOne] = useState<{ domain: string, name: string } | null>(null)
  const disconnectButton = useRef<HTMLButtonElement>(null)
  /** Opened from the title's menu: the sheet hands focus back to the title, so it stays there. */
  const disconnectFromMenu = useRef(false)
  const runDisconnect = async (domains: string[], onProgress: (finished: number, total: number) => void) => {
    const revoker = managers.permissionsManager as unknown as PermissionsRevoker | undefined
    if (!revoker) { toast.error(t('appsx_disconnect_failed', { count: domains.length })); return }
    const results = await disconnectApps(revoker, domains, onProgress)
    const done = results.filter(result => result.done)
    const failed = results.length - done.length
    for (const result of results) {
      if (!result.revoked.length) continue
      // Any Manage access list still on screen drops what was revoked.
      window.dispatchEvent(new CustomEvent('protocol-permissions-changed', { detail: { op: 'revoke', originator: originatorOf(result.domain), revoked: result.revoked.map(token => ({ txid: token.txid, outputIndex: token.outputIndex, counterparty: token.counterparty })) } }))
    }
    if (done.length && profileId && removeRecentApps(profileId, done.map(result => result.domain))) {
      window.dispatchEvent(new CustomEvent('recentAppsUpdated', { detail: { profileId } }))
    }
    reloadAccess()
    setDisconnecting(false)
    if (done.length && done.length === unused.apps.length && connectedFilter === 'stale') setConnectedFilter('all')
    if (done.length) toast.success(t('appsx_disconnect_done', { count: done.length }))
    if (failed) toast.error(t('appsx_disconnect_failed', { count: failed }))
  }
  /** after the sheet: back to the button, or to the list if the button has gone */
  const afterDisconnectSheet = () => {
    const button = disconnectFromMenu.current ? null : disconnectButton.current
    disconnectFromMenu.current = false
    if (button?.isConnected) button.focus()
    else if (!document.activeElement || document.activeElement === document.body) panel.current?.focus()
  }

  // Arrow keys move through the cards following the grid's columns; Enter opens the app.
  const roving = useRovingList(apps.length, { grid: true, manageInner: true, onActivate: index => { if (apps[index]) launch(apps[index]) } })
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: roving.focusActive })
  const { focusIndex } = roving
  useEffect(() => {
    const domain = refocus.current
    if (!domain) return
    const index = apps.findIndex(app => app.domain === domain)
    if (index < 0) return
    refocus.current = null
    requestAnimationFrame(() => focusIndex(index))
  }, [apps, focusIndex])
  const current = apps[roving.active]

  const mac = isMacPlatform()
  const cardShortcuts = (app: AppCard) => ['Enter', ...(isConnected(app) ? [ariaKeyShortcuts('mod+enter', mac), ariaKeyShortcuts('mod+shift+P', mac)] : [])].join(' ')
  /** Shift+F10 opens the row menu; on a connected app, ⌘Enter manages access and ⌘⇧P pins it. */
  const cardKeyDown = (app: AppCard) => (event: KeyboardEvent<HTMLElement>) => {
    menu.rowProps(app).onKeyDown(event)
    if (event.defaultPrevented || !isConnected(app)) return
    const action = appCardShortcut(event, mac)
    if (!action) return
    event.preventDefault()
    if (action === 'manage') manage(app)
    else void togglePin(app)
  }

  const clearFilters = () => { setSearch(''); setCategory(ALL_CATEGORIES); searchField.inputRef.current?.focus() }
  const showCategory = (key: string) => { setTab('discover'); setCategory(key) }
  const filtering = !!search.trim() || (tab === 'discover' && activeCategory !== ALL_CATEGORIES)
  const firstLoad = tab === 'discover' && loading && !catalog.length

  usePageCommands('apps', [
    { id: 'apps.search', title: t('cmd_apps_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find'], perform: () => { searchField.inputRef.current?.focus() } },
    { id: 'apps.connected', title: t('cmd_apps_connected'), section: 'page', icon: SettingsOutlineIcon, keywords: ['manage', 'access', 'pinned'], perform: () => setTab('connected') },
    { id: 'apps.discover', title: t('cmd_apps_discover'), section: 'page', icon: AppsOutlineIcon, keywords: ['directory', 'catalog'], perform: () => setTab('discover') },
    ...(current ? [
      { id: 'apps.open', title: t('cmd_open_app', { name: current.name }), subtitle: current.domain, section: 'page', icon: OpenOutlineIcon, app: { name: current.name, domain: current.domain, iconUrl: (current as any).iconImageUrl }, shortcut: 'enter', perform: () => launch(current) },
      ...(isConnected(current) ? [
        { id: 'apps.manage', title: t('apps_v2_cmd_manage', { name: current.name }), subtitle: current.domain, section: 'page', icon: ShieldCheckmarkOutlineIcon, shortcut: 'mod+enter', keywords: ['permissions', 'revoke', 'access'], perform: () => manage(current) },
        { id: 'apps.pin', title: t(recentApps.find(entry => bare(entry.domain) === bare(current.domain))?.isPinned ? 'apps_v2_cmd_unpin' : 'apps_v2_cmd_pin', { name: current.name }), section: 'page', icon: PinOutlineIcon, shortcut: 'mod+shift+P', keywords: ['favourite', 'favorite'], perform: () => void togglePin(current) },
      ] satisfies Command[] : []),
      { id: 'apps.copy-address', title: t('apps_v2_cmd_copy_address', { name: current.name }), section: 'page', icon: CopyOutlineIcon, keywords: ['url', 'link'], perform: () => void copyFromCommand(appAddress(current), t) },
      { id: 'apps.row-actions', title: t('cmd_apps_actions', { name: current.name }), section: 'page', icon: EllipsisHorizontalIcon, shortcut: 'shift+F10', perform: () => { requestAnimationFrame(() => roving.activeElement()?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.click()) } },
    ] satisfies Command[] : []),
    ...(categories.length > 1 ? categories.slice(0, 8).map(entry => ({ id: `apps.category.${entry.key}`, title: t('apps_v2_cmd_category', { category: entry.label }), section: 'page', icon: GridOutlineIcon, keywords: ['category', 'filter'], perform: () => showCategory(entry.key) }) satisfies Command) : []),
  ], [t, current?.domain, current?.name, current?.url, linked, recentApps, categories, profileId])

  /** the visible More button; the same menu opens on right-click or Shift+F10 */
  const moreButton = (app: AppCard, sx = {}) => <Tooltip title={t('apps_more_actions')}><IconButton size="small" aria-label={t('apps_more_actions_for', { name: app.name })} aria-haspopup="menu" aria-expanded={menu.opened?.item === app} onClick={event => menu.openFrom(app, event.currentTarget)} sx={sx}><EllipsisHorizontalIcon fontSize="small" /></IconButton></Tooltip>
  const openButton = (app: AppCard, nameId: string) => <Button size="small" onClick={() => launch(app)} aria-describedby={nameId} variant="contained" disableElevation endIcon={<OpenOutlineIcon sx={{ fontSize: 15 }} />} sx={OPEN_SX}>{t('apps_menu_open')}</Button>
  const manageButton = (app: AppCard, nameId: string) => <Button size="small" component={RouterLink} to={manageRoute(app)} aria-label={t('home_manage_access_for', { name: app.name })} aria-describedby={nameId} startIcon={<SettingsOutlineIcon sx={{ fontSize: 16 }} />} sx={{ ...TONAL_SX, bgcolor: 'transparent' }}>{t('apps_details_manage')}</Button>

  /**
   * Discover: a store tile (App Store / Play). Icon, name, a one-line subtitle, then category,
   * New and "Connected"; one pill top-right: Get (opens it, which is how it connects) or Open
   * once you use it. The card opens the app's page; Manage and copy are in the ⋯ menu.
   */
  const getButton = (app: AppCard, nameId: string, connected: boolean) => <Button size="small" variant={connected ? 'contained' : 'outlined'} disableElevation aria-describedby={nameId}
    onClick={event => { event.stopPropagation(); launch(app) }} sx={{ ...OPEN_SX, minWidth: 64, flexShrink: 0, ...(connected ? {} : { borderColor: 'transparent', bgcolor: tint(0.08), color: 'text.primary', '&:hover': { bgcolor: tint(0.12), borderColor: 'transparent' } }) }}>
    {connected ? t('apps_menu_open') : t('apps_get')}
  </Button>
  const discoverCard = (app: AppCard, index: number) => {
    const nameId = `app-card-${index}-name`
    const connected = isConnected(app)
    const subtitle = describes(app) ? subtitleOf(app) : ''
    return <Paper key={`${app.domain}-${index}`} {...menu.rowProps(app)} {...roving.itemProps(index)} role="group" aria-labelledby={nameId} aria-keyshortcuts={cardShortcuts(app)}
      onClick={() => setDetails(app)}
      onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget && !event.metaKey && !event.ctrlKey) { event.preventDefault(); setDetails(app); return } cardKeyDown(app)(event) }}
      sx={{ ...CARD_SX, cursor: 'pointer', gap: 1.25 }}>
      <Stack direction="row" gap={1.75} alignItems="flex-start">
        <AppTile name={app.name || app.domain} icon={app.icon} domain={app.domain} size={56} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" gap={0.75} sx={{ minWidth: 0 }}>
            <Typography id={nameId} variant="h6" component="h2" noWrap title={app.name} sx={{ lineHeight: 1.3, minWidth: 0 }}>{app.name}</Typography>
            <AppTrustBadge originator={app.domain} manifestName={app.name} />
          </Stack>
          <Typography variant="body2" color="text.secondary" title={subtitle || undefined} sx={{ mt: 0.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{subtitle || app.domain}</Typography>
        </Box>
        <Stack direction="row" alignItems="center" gap={0.25} sx={{ flexShrink: 0 }}>
          {getButton(app, nameId, connected)}
          <Box onClick={event => event.stopPropagation()}>{moreButton(app, { mr: -1 })}</Box>
        </Stack>
      </Stack>
      {(app.category || connected || isNew(app)) && <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ pl: 9 }}>
        {isNew(app) && <Box component="span" sx={{ ...PILL_SX, fontWeight: 700, color: 'background.paper', bgcolor: 'text.primary' }}>{t('apps_new')}</Box>}
        {app.category && <Box component="span" sx={PILL_SX}>{categoryLabel(app.category)}</Box>}
        {connected && <Stack component="span" direction="row" alignItems="center" gap={0.5} sx={{ typography: 'caption', color: 'text.secondary' }}><ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ fontSize: 14, color: 'success.main' }} />{t('apps_v2_connected_badge')}</Stack>}
      </Stack>}
    </Paper>
  }

  /** The New shelf: the latest listings in one row, as the stores lead with. */
  const newShelf = newest.length > 1 && <Box component="section" aria-labelledby="apps-new-title" sx={{ mb: 3.5 }}>
    <Typography id="apps-new-title" variant="subtitle1" component="h2" sx={{ fontWeight: 600, mb: 1.25 }}>{t('apps_new_shelf')}</Typography>
    <Stack direction="row" gap={1.5} sx={{ overflowX: 'auto', pb: 1, scrollSnapType: 'x mandatory', maskImage: 'linear-gradient(to right, #000 calc(100% - 32px), transparent)' }}>
      {newest.map(app => <ButtonBase key={app.domain} onClick={() => setDetails(app)} aria-label={app.name}
        sx={{ flexShrink: 0, width: 260, scrollSnapAlign: 'start', borderRadius: 4, overflow: 'hidden', textAlign: 'left', display: 'block', bgcolor: 'background.paper', '&:hover': { backgroundImage: wash(0.04) }, '&.Mui-focusVisible': focusRing(2) }}>
        <Box sx={{ height: 96, background: app.banner ? `center / cover no-repeat url("${app.banner}")` : theme => `radial-gradient(120% 120% at 0% 0%, ${alpha(theme.palette.text.primary, 0.1)}, transparent 70%)`, display: 'grid', placeItems: 'center' }}>
          {!app.banner && <AppTile name={app.name} icon={app.icon} domain={app.domain} size={48} />}
        </Box>
        <Box sx={{ p: 1.75 }}>
          <Typography variant="subtitle2" noWrap>{app.name}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{subtitleOf(app) || app.domain}</Typography>
        </Box>
      </ButtonBase>)}
    </Stack>
  </Box>

  /** Connected: a calm row per app, Open first, Manage access beside it, pin on hover */
  const numbers = new Intl.NumberFormat(i18n.language)
  // Auto-pay: what each app was paid without a prompt in the last 24 hours (when anything).
  const autoPaidOf = useAutoPaidLast24h()
  /**
   * How much of its monthly limit an app has used: "1,200 of 10,000 sats this month" over a slim
   * meter, with "Almost at its limit" from 80% and "Limit reached — the app will ask again" at
   * 100%, in the warning colour (the words carry it; the meter is decoration).
   */
  const usageLine = (usage: SpendUsage, id: string) => <Stack direction="row" alignItems="center" columnGap={1} rowGap={0.25} flexWrap="wrap" sx={{ mt: 0.75 }}>
    <Box aria-hidden="true" sx={{ flex: '0 0 auto', width: 96, height: 4, borderRadius: 999, bgcolor: tint(0.1), overflow: 'hidden' }}>
      <Box sx={{ width: `${usage.percent}%`, minWidth: usage.spent > 0 ? 4 : 0, height: '100%', borderRadius: 999, bgcolor: meterFill(usage.level) }} />
    </Box>
    <Typography id={id} variant="caption" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
      {usage.level === 'reached'
        ? <Box component="span" sx={{ color: 'warning.main', fontWeight: 600 }}>{t('appsx_limit_reached')}</Box>
        : <>{t('appsx_usage', { spent: numbers.format(usage.spent), limit: numbers.format(usage.limit) })}{usage.level === 'near' && <>{' · '}<Box component="span" sx={{ color: 'warning.main', fontWeight: 600 }}>{t('appsx_near_limit')}</Box></>}</>}
    </Typography>
  </Stack>
  const connectedRow = (app: AppCard, index: number) => {
    const nameId = `app-row-${index}-name`
    const when = relativeTime(app.lastUsed, Date.now(), i18n.language)
    const granted = access[bare(app.domain)]
    const usage = spendUsage(granted)
    const usageId = `app-row-${index}-usage`
    const autoPaid = autoPaidOf(app.domain)
    return <Box key={app.domain} {...menu.rowProps(app)} {...roving.itemProps(index)} onKeyDown={cardKeyDown(app)} role="group" aria-labelledby={nameId} aria-describedby={usage ? `app-row-${index}-meta ${usageId}` : `app-row-${index}-meta`} aria-keyshortcuts={cardShortcuts(app)} sx={ROW_SX}>
      <AppTile name={app.name || app.domain} icon={app.icon} domain={app.domain} size={40} />
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" alignItems="center" gap={0.75} sx={{ minWidth: 0 }}>
          <Typography id={nameId} variant="subtitle1" component={sectioned ? 'h3' : 'h2'} noWrap title={app.name} sx={{ fontWeight: 600, lineHeight: 1.35, minWidth: 0 }}>{app.name}</Typography>
          {/* After the directory's first answer, so the badge reads it rather than load its own. */}
          {(catalog.length > 0 || !loading) && <AppTrustBadge originator={app.domain} manifestName={app.name} />}
        </Stack>
        {/* With the month's spending known, the meter says the limit; otherwise the line does. */}
        <Typography id={`app-row-${index}-meta`} variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[app.domain, when ? t('apps_v2_last_used', { when }) : (isStale(app) ? t('apps_not_used_lately') : ''), granted?.spend && !usage ? t('apps_can_spend', { amount: numbers.format(granted.spend) }) : '', granted?.identity ? t('apps_sees_identity') : '', autoPaid > 0 ? t('autopay_paid_24h', { amount: t('autopay_sats', { amount: numbers.format(autoPaid) }) }) : ''].filter(Boolean).join(' · ')}</Typography>
        {usage && usageLine(usage, usageId)}
      </Box>
      <Stack direction="row" alignItems="center" gap={0.75} sx={{ ml: 'auto', flexShrink: 0 }}>
        <Tooltip title={app.isPinned ? t('apps_v2_unpin') : t('apps_v2_pin')}>
          <IconButton className="pin-toggle" size="small" aria-pressed={!!app.isPinned} aria-label={t('apps_v2_pin_name', { name: app.name })} onClick={() => void togglePin(app)} sx={{ color: app.isPinned ? 'text.primary' : 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <PinOutlineIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        {manageButton(app, nameId)}
        {openButton(app, nameId)}
        {moreButton(app, { mr: -0.5 })}
      </Stack>
    </Box>
  }

  const section = (titleKey: string, id: string, rows: AppCard[], offset: number) => <Box component="section" aria-labelledby={id} key={id}>
    <Typography id={id} variant="overline" component="h2" color="text.secondary" sx={{ display: 'block', px: 1, mb: 1 }}>{t(titleKey)}</Typography>
    <Paper sx={{ borderRadius: 4, p: 1 }}>{rows.map((app, i) => connectedRow(app, offset + i))}</Paper>
  </Box>

  const filteringConnected = tab === 'connected' && connectedFilter !== 'all' && connectedAll.length > 0
  const empty = filteringConnected && !search.trim()
    ? <EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('apps_v2_no_match_title')} body={t('appsx_filter_empty_body')} action={{ label: t('appsx_show_all'), onClick: () => setConnectedFilter('all') }} />
    : filtering
    ? <EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('apps_v2_no_match_title')} body={t('apps_v2_no_match_body')}
      action={directoryMatches ? { label: t('apps_v2_look_in_discover'), onClick: () => setTab('discover') } : { label: t('apps_v2_clear_search'), onClick: clearFilters }} />
    : tab === 'connected'
      ? <EmptyState art={<ConnectedAppsArt />} headingComponent="h2" title={t('apps_v2_connected_empty_title')} body={t('apps_v2_connected_empty_body')} action={{ label: t('apps_v2_discover_apps'), onClick: () => setTab('discover') }} />
      : <EmptyState art={<AppsArt />} headingComponent="h2" title={t('apps_v2_directory_empty_title')} body={t('apps_v2_directory_empty_body')} action={{ label: t('try_again'), onClick: retry }} />

  // The same page width as Activity and Settings: rows and cards stay easy to scan.
  return <Box sx={{ maxWidth: 880 }}>
    <ViewHeader title={t('apps_v2_title')} description={t('apps_v2_subtitle')} sx={{ mb: 3 }} menu={[
      { id: 'permissions', label: t('perms_cmd_go'), icon: ShieldCheckmarkOutlineIcon, onClick: () => history.push('/dashboard/permissions') },
      ...(unused.apps.length ? [{ id: 'disconnect', label: t('appsx_disconnect_unused'), icon: RemoveCircleOutlineIcon, onClick: () => { disconnectFromMenu.current = true; setDisconnecting(true) } }] : []),
    ]} />
    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={{ xs: 2, sm: 1 }} sx={{ mb: 3 }}>
      <Tabs value={tab} onChange={(_, next: AppsTab) => setTab(next)} aria-label={t('apps_v2_title')} sx={theme => ({ ...pillTabs(theme), alignSelf: { xs: 'flex-start', sm: 'center' } })}>
        <Tab value="connected" id="apps-tab-connected" aria-controls="apps-tabpanel" label={<Stack component="span" direction="row" alignItems="center" gap={0.75}>
          {t('apps_v2_tab_connected')}
          {!!recentApps.length && <Box component="span" sx={{ ...PILL_SX, py: 0, fontVariantNumeric: 'tabular-nums' }}>{recentApps.length}</Box>}
        </Stack>} />
        <Tab value="discover" id="apps-tab-discover" aria-controls="apps-tabpanel" label={t('apps_v2_tab_discover')} />
      </Tabs>
      <TextField size="small" type="search" placeholder={searchPlaceholder} value={search} onChange={event => setSearch(event.target.value)} inputRef={searchField.inputRef} inputProps={{ ...searchField.inputProps, 'aria-label': t('cmd_apps_search') }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 20 }} aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }} sx={{ ...expandingSearchSx(300), alignSelf: { xs: 'flex-end', sm: 'center' } }} />
      {/* How the directory is shown: right of the search, as they shape the whole list. */}
      {tab === 'discover' && <Stack direction="row" alignItems="center" gap={0.75} sx={{ flexShrink: 0 }}>
        {linked.size > 0 && <ButtonBase aria-pressed={hideUsed} onClick={() => setHideUsed(!hideUsed)} sx={filterChipSx(hideUsed)}>{t('apps_hide_used')}</ButtonBase>}
        <ButtonBase aria-haspopup="menu" aria-expanded={!!sortMenu} onClick={event => setSortMenu(event.currentTarget)} sx={filterChipSx(false)}>
          {t(`apps_sort_${discoverSort}`)}<ChevronDownIcon aria-hidden="true" sx={{ fontSize: 15 }} />
        </ButtonBase>
        <Menu anchorEl={sortMenu} open={!!sortMenu} onClose={() => setSortMenu(null)}>
          {DISCOVER_SORTS.map(sort => <MenuItem key={sort} selected={sort === discoverSort} onClick={() => { setDiscoverSort(sort); setSortMenu(null) }}>{t(`apps_sort_${sort}`)}</MenuItem>)}
        </Menu>
      </Stack>}
    </Stack>
    {/* how many apps a search or category leaves, for screen readers */}
    <Box role="status" sx={visuallyHidden}>{(filtering || filteringConnected) && !firstLoad && !waitingForAccess ? t('apps_v2_results', { n: apps.length }) : ''}</Box>
    {error && <Alert severity="info" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>}
    {/* A failed refresh keeps the directory already shown. */}
    {loadError && catalog.length > 0 && tab === 'discover' && <Alert severity="info" sx={{ mb: 3 }} action={<Button onClick={() => void load()} disabled={loading}>{t('try_again')}</Button>}>{t('apps_load_failed')}. {t('apps_load_failed_body')}</Alert>}
    {tab === 'connected' && recentApps.length > 0 && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 2, color: 'text.secondary' }}>
      <ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ fontSize: 18, color: 'success.main' }} />
      <Typography variant="body2">{t('apps_v2_connected_note')}</Typography>
      {/* Everything every app may do, in one place. */}
      <Button size="small" component={RouterLink} to="/dashboard/permissions" sx={{ ...TONAL_SX, ml: 'auto', flexShrink: 0 }}>{t('trustx_all_permissions')}</Button>
    </Stack>}
    {tab === 'discover' && <CategoryFilter categories={categories} value={activeCategory} total={directory.length} onChange={setCategory} />}
    {/* Connected: what deserves a look. Only the filters something matches, with their counts. */}
    {tab === 'connected' && connectedAll.length > 0 && (connectedCounts.spend + connectedCounts.stale + connectedCounts.identity > 0 || connectedFilter !== 'all') && <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1} sx={{ mb: 3 }}>
      <Stack role="group" aria-label={t('apps_connected_filters')} direction="row" flexWrap="wrap" gap={1}>
        {CONNECTED_FILTERS.filter(filter => filter === 'all' || connectedCounts[filter] > 0 || connectedFilter === filter).map(filter =>
          <ButtonBase key={filter} aria-pressed={connectedFilter === filter} onClick={() => setConnectedFilter(filter)} sx={filterChipSx(connectedFilter === filter)}>
            {t(`apps_filter_${filter}`)}<Box component="span" sx={{ color: 'text.secondary', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>{connectedCounts[filter]}</Box>
          </ButtonBase>)}
      </Stack>
      {/* One step to tidy up: shown while some apps haven't been used for 3 months. */}
      {unused.apps.length > 0 && <Button ref={disconnectButton} size="small" aria-haspopup="dialog" onClick={() => setDisconnecting(true)} sx={{ ...TONAL_SX, ml: { sm: 'auto' }, height: 32 }}>{t('appsx_disconnect_unused')}</Button>}
    </Stack>}
    <Box ref={panel} tabIndex={-1} role="tabpanel" id="apps-tabpanel" aria-labelledby={`apps-tab-${tab}`} sx={{ outline: 'none' }}>
      {tab === 'discover' && loading && !catalog.length ? <SkeletonRegion label={t('a11y_home_loading_apps')}><DiscoverSkeleton /></SkeletonRegion>
        : waitingForAccess && !apps.length ? <SkeletonRegion label={t('appsx_checking_access')}><ConnectedSkeleton /></SkeletonRegion>
        : tab === 'discover' && loadError && !catalog.length ? <Paper sx={{ borderRadius: 4 }}><LoadFailed headingComponent="h2" title={t('apps_load_failed')} body={t('apps_load_failed_body')} onRetry={retry} /></Paper>
        : !apps.length ? <Paper sx={{ borderRadius: 4 }}>{empty}</Paper>
        : tab === 'discover' ? <>{!filtering && newShelf}<Box {...roving.containerProps} sx={{ ...GRID, ...GRID_QUIET_SX }}>{apps.map(discoverCard)}</Box></>
        : <Box {...roving.containerProps} sx={{ ...ROVING_LIST_SX, display: 'flex', flexDirection: 'column', gap: 3 }}>
          {sectioned
            ? [section('apps_v2_pinned', 'apps-pinned-title', pinned, 0), ...(recent.length ? [section('apps_v2_recent', 'apps-recent-title', recent, pinned.length)] : [])]
            : <Paper sx={{ borderRadius: 4, p: 1 }}>{apps.map(connectedRow)}</Paper>}
        </Box>}
      {apps.length > 0 && !firstLoad && <KeyHints canManage={tab === 'connected'} />}
    </Box>
    <DisconnectSheet open={disconnecting} apps={unused.apps} ticked={unused.ticked} onClose={() => setDisconnecting(false)} onConfirm={runDisconnect} onExited={afterDisconnectSheet} />
    <AppDetailsSheet app={details} connected={!!details && isConnected(details)} onClose={() => setDetails(null)} onOpen={app => launch(app)} onManage={app => { setDetails(null); manage(app) }} />
    <RowMenu menu={menu} label={menu.opened ? t('apps_more_actions_for', { name: menu.opened.item.name }) : ''} items={app => [
      { label: t('apps_menu_open'), icon: <OpenOutlineIcon fontSize="small" />, onClick: () => launch(app) },
      ...(isConnected(app) ? [
        { label: t('apps_menu_manage'), icon: <SettingsOutlineIcon fontSize="small" />, onClick: () => manage(app) },
        { label: recentApps.find(entry => bare(entry.domain) === bare(app.domain))?.isPinned ? t('apps_v2_unpin') : t('apps_v2_pin'), icon: <PinOutlineIcon fontSize="small" />, onClick: () => void togglePin(app) },
      ] : []),
      { label: t('apps_menu_copy_address'), icon: <CopyOutlineIcon fontSize="small" />, copy: () => appAddress(app) },
      // last, set apart and red: it asks first (DisconnectAppSheet)
      ...(isConnected(app) ? [{ label: t('apps_menu_disconnect'), icon: <UnlinkOutlineIcon fontSize="small" />, danger: true, onClick: () => setDisconnectOne({ domain: app.domain, name: app.name || app.domain }) }] : []),
    ]} />
    <DisconnectAppSheet app={disconnectOne} onClose={() => setDisconnectOne(null)} onDone={reloadAccess} />
  </Box>
}

/** Category chips while the directory loads: the row the filter will fill, the first chip as if picked. */
const CHIP_WIDTHS = [64, 92, 78, 104, 86, 72, 96]
/** Card text lines, varied a little so the grid doesn't read as a pattern. */
const CARD_WIDTHS = [['58%', '88%', '64%'], ['44%', '92%', '52%'], ['66%', '80%', '70%'], ['50%', '86%', '48%'], ['62%', '90%', '58%'], ['40%', '84%', '66%']]

/**
 * Discover, loading: the category chips, then the directory's cards as they'll look (a 56px app
 * tile, the name and two lines beside it, Get and ⋯ on the right, a category pill below).
 */
function DiscoverSkeleton() {
  return <Box aria-hidden="true">
    <Stack direction="row" gap={1} sx={{ mb: 3, py: 0.5, overflow: 'hidden', maskImage: 'linear-gradient(to right, #000 calc(100% - 32px), transparent)' }}>
      {CHIP_WIDTHS.map((width, index) => <SkeletonBlock key={index} width={width} height={32} radius={16} sx={index === 0 ? { bgcolor: tint(0.12) } : undefined} />)}
    </Stack>
    <Box sx={GRID}>
      {CARD_WIDTHS.map(([name, line1, line2], index) => <Paper key={index} sx={{ ...CARD_SX, gap: 1.25, '&:hover': {}, '&:active': {} }}>
        <Stack direction="row" gap={1.75} alignItems="flex-start">
          <SkeletonBlock width={56} height={56} radius={13} />
          <Stack sx={{ flex: 1, minWidth: 0, pt: 0.5 }} gap={1}>
            <SkeletonBlock width={name} height={16} />
            <SkeletonBlock width={line1} height={11} />
            <SkeletonBlock width={line2} height={11} />
          </Stack>
          <Stack direction="row" alignItems="center" gap={0.75} sx={{ flexShrink: 0 }}>
            <SkeletonBlock width={56} height={32} radius={16} />
            <SkeletonBlock width={24} height={24} radius={12} />
          </Stack>
        </Stack>
        <Stack direction="row" gap={1} sx={{ pl: 9 }}>
          <SkeletonBlock width={index % 2 ? 64 : 80} height={20} radius={10} />
        </Stack>
      </Paper>)}
    </Box>
  </Box>
}

/** Connected, while access loads: rows as they'll look (a 40px tile, name and details, Manage and Open). */
function ConnectedSkeleton() {
  return <Paper aria-hidden="true" sx={{ borderRadius: 4, p: 1 }}>
    {[['42%', '64%'], ['34%', '58%'], ['48%', '70%']].map(([name, meta], index) => <Box key={index} sx={{ ...ROW_SX, '&:hover': {}, '&:active': {} }}>
      <SkeletonBlock width={40} height={40} radius={9} />
      <Stack sx={{ flex: 1, minWidth: 0 }} gap={0.75}>
        <SkeletonBlock width={name} height={14} />
        <SkeletonBlock width={meta} height={10} />
      </Stack>
      <SkeletonBlock width={88} height={32} radius={16} />
      <SkeletonBlock width={64} height={32} radius={16} />
    </Box>)}
  </Paper>
}
