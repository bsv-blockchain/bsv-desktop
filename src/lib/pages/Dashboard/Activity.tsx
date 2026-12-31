/**
 * Activity: every payment and app action in this wallet, newest first.
 *
 * Ordered by what people come here for:
 *   most often   scan what moved lately, check a payment’s status, find one
 *                transaction (search or a filter), copy its ID or open it on the explorer
 *   now and then load older activity, read a transaction's details
 *   rarely       technical fields (status code, version, lock time), behind "Technical details"
 *
 * The list keeps the wallet's order, cut into days ("Today", "Yesterday", "Tuesday", "12 March")
 * when the wallet can say when each action was made (activity/useActionTimes.ts). Search finds a
 * name (a contact or an app), a description, a private note, an amount or a transaction ID, and
 * /dashboard/activity?search=… opens with one filled in. The Filters sheet adds status, type,
 * app, tag, amount and when (the day it was made); its choices are kept on this computer per
 * wallet and network until cleared. Export CSV saves what the search and filters show, reading
 * older activity (and its times) first so nothing is left out.
 * Amounts follow the home screen's "Hide balance".
 */
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react'
import { Alert, Box, Button, IconButton, InputAdornment, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'

import type { WalletAction } from '@bsv/sdk'
import { useTranslation } from 'react-i18next'
import { useHistory, useLocation } from 'react-router-dom'
import { relativeTime } from './Apps/appsModel'
import { openUrl } from '../../utils/openUrl'
import { toast } from '../../utils/toast'
import { SkeletonList, SkeletonRegion } from '../../components/Skeleton'
import AmountDisplay from '../../components/AmountDisplay'
import { EmptyState } from '../../components/art/EmptyState'
import { ActivityArt } from '../../components/art/ActivityArt'
import { NoMatchArt } from '../../components/art/NoMatchArt'
import { HealthyArt } from '../../components/art/HealthyArt'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { readRecentActions } from '../../utils/walletOverview'
import { useWalletOverview } from '../../hooks/useWalletOverview'
import { wocExplorerBase } from '../../utils/woc'
import { AppsOutlineIcon, ArrowDownIcon, CopyOutlineIcon, DownloadOutlineIcon, PersonAddOutlineIcon, SettingsOutlineIcon, EllipsisHorizontalIcon, EyeOffOutlineIcon, EyeOutlineIcon, FileTrayOutlineIcon, OpenOutlineIcon, OptionsOutlineIcon, CloseIcon, ReceiptOutlineIcon, RefreshIcon, SearchIcon, SyncOutlineIcon } from '../../components/icons'
import { ArrowUpRightIcon } from '../../components/icons/moneyArrows'
import { usePageCommands, type Command } from '../../components/shell/commands'
import { Kbd, ShortcutKeys } from '../../components/shell/Kbd'
import { ariaKeyShortcuts, isMacPlatform } from '../../components/shell/shortcuts'
import LoadFailed from './LoadFailed'
import { RowMenu, useRowMenu } from './RowMenu'
import { useWalletRefresh } from './useWalletRefresh'
import { ROVING_ATTR, ROVING_LIST_SX, ROVING_ROW_SX, useRovingList } from './useRovingList'
import { expandingSearchSx, useSearchField } from './useSearchField'
import { readLocal, readSession, scopedViewKey, VIEW_KEYS, writeChoice, writeSession } from './viewState'
import { copyFromCommand } from './copyCommand'
import { ActivityAmount, TxFace, quickActionsFor, saveContactFrom, useActionWho, whoName, type ActionWho, type QuickAction } from './activity/ActivityParts'
import { ActivityDetails, type ActivityOverview } from './activity/ActivityDetails'
import { ACTIVITY_PANEL_ID, ActivityFilters, activityTabId } from './activity/ActivityFilters'
import { useHideBalance } from './activity/useHideBalance'
import { actionTimeOf, dateFilterOn, localDay, matchesWhen, ACTIVITY_WHEN, type ActivityDates, type ActivityWhen, activityDirection, dayHeading, groupByDay, activityKind, activityTags, knownDescriptionKey, ACTIVITY_ADVANCED_VIEW_KEY, ACTIVITY_FILTER_VIEW_KEY, NO_ADVANCED_FILTER, activityState, advancedCount, countByFilter, fallbackTitleKey, filterOptions, isCopyShortcut, parseAdvanced, parseFilter, shortTxid, statusKeys, selectedActivity, visibleActivity, type ActivityFilter, type AdvancedFilter } from './activity/activityModel'
import { ActivityFilterSheet, KIND_LABEL_KEYS, STATE_LABEL_KEYS, tagName, whenChipLabel } from './activity/ActivityFilterSheet'
import { readActionTimes, useActionTimes } from './activity/useActionTimes'
import { activityCsv, activityCsvFileName, type ActivityCsvRow } from './activity/activityCsv'
import { useActionNotes } from './activity/useActionNotes'

/** The quick actions' icons (each button is named by its tooltip text). */
const QUICK_ICONS: Record<QuickAction, JSX.Element> = {
  'pay-again': <ArrowUpRightIcon sx={{ fontSize: 17 }} />,
  'save-contact': <PersonAddOutlineIcon sx={{ fontSize: 17 }} />,
  'open-app': <AppsOutlineIcon sx={{ fontSize: 17 }} />,
  'manage-app': <SettingsOutlineIcon sx={{ fontSize: 17 }} />,
  'check-again': <RefreshIcon sx={{ fontSize: 17 }} />,
  'woc': <OpenOutlineIcon sx={{ fontSize: 17 }} />,
  'copy': <CopyOutlineIcon sx={{ fontSize: 17 }} />,
}

/** What a page can ask of its activity list from the keyboard or the ⌘K palette. */
export interface ActivityListHandle {
  /** move focus into the list (Down from the search field); false when there are no rows */
  focus: () => boolean
  /** open the right-click menu of the row the keyboard is on */
  openMenu: () => boolean
  /** open an action's details sheet (the tray's recent activity, ?txid=…) */
  open: (action: WalletAction) => void
}

/**
 * Rows in one group are parted by a hairline inset to the text (16px pad + 40px avatar + 16px gap), Raycast
 * settings style, never a full-bleed border. Hidden on the row the pointer or keyboard is on.
 */
const ROW_DIVIDER_SX = {
  '&::after': { content: '""', position: 'absolute', left: 72, right: 0, bottom: 0, height: '1px', bgcolor: (theme: Theme) => theme.tokens.hairline, pointerEvents: 'none' },
  '&:hover::after, &:focus-visible::after': { opacity: 0 },
} as const

/** The element that scrolls the page: the nearest scrolling ancestor, or the document. */
function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return (document.scrollingElement as HTMLElement | null) ?? null
}

/**
 * Wallet activity rows. Each row opens its payment details; right-click (or Shift+F10 / the
 * ContextMenu key on a focused row) opens a menu with the same actions as the details sheet,
 * and ⌘C (Ctrl+C) on a focused row copies its transaction ID.
 * `skeletonRows`: how many placeholder rows to draw on first load. `onRetry` shows a load
 * failure with Try again (when `failed` and nothing has loaded). `masked`: amounts as "•••".
 * `times`: when each action was made (by txid); given, the rows are grouped under day headings
 * (at `headingComponent`'s level), and the keyboard still moves through every row as one list.
 */
export function ActivityList({ actions, overview, empty, loading, emptyAction = false, skeletonRows = 5, failed = false, onRetry, headingComponent = 'h3', handle, masked = false, times, dayHeadings = true }: { actions: WalletAction[]; overview?: ActivityOverview; empty?: ReactNode; /** group under day headings when times are known (Home's short list doesn't) */ dayHeadings?: boolean; masked?: boolean; loading?: boolean; emptyAction?: boolean; skeletonRows?: number; failed?: boolean; onRetry?: () => void; headingComponent?: 'h2' | 'h3'; handle?: MutableRefObject<ActivityListHandle | null>; times?: ReadonlyMap<string, number> }) {
  const { chain, activeProfile, managers } = useContext(WalletContext)
  const { t, i18n } = useTranslation()
  const dayId = useId()
  const [selection, setSelected] = useState<WalletAction | null>(null)
  const selected = selectedActivity(selection, overview?.actions ?? actions)
  useLayoutEffect(() => { setSelected(null) }, [chain, activeProfile?.identityKey, managers.permissionsManager])
  useLayoutEffect(() => { if (selection && !selected) setSelected(null) }, [selection, selected])
  const explorer = chain !== 'ttn' && chain !== 'tstn'
  const quickFor = (action: WalletAction, who: ActionWho) => quickActionsFor(action, who, explorer).filter(id => {
    if (id === 'check-again') return !!overview && !overview.refreshing
    if (id === 'pay-again') return !overview?.stale && !overview?.refreshing
    return true
  })
  const menu = useRowMenu<WalletAction>()
  const mac = isMacPlatform()
  // A library's own wording ("Anoint host for overlay routing") is shown in plain words.
  const describe = (action: WalletAction) => { const known = knownDescriptionKey(action.description); return known ? t(known) : action.description || t(fallbackTitleKey(action)) }
  const whoOf = useActionWho()
  const { noteOf } = useActionNotes()
  /** A saved contact names the row (what it was for goes underneath); otherwise what it was for does. */
  const title = (action: WalletAction) => { const who = whoOf(action); return who.contact ? whoName(who) : describe(action) }
  const KIND_KEYS = { address: 'activity_kind_address', identity: 'activity_kind_identity', funding: 'activity_kind_funding', app: 'activity_kind_app' } as const
  /** The second line: who (when the title didn't say), else what an app tagged it, else its kind. */
  const context = (action: WalletAction) => {
    const who = whoOf(action)
    if (who.contact) return describe(action)
    const name = whoName(who)
    if (name) return name
    const tag = activityTags(action)[0]
    if (tag) return tagName(tag)
    const kind = activityKind(action)
    return kind === 'other' ? '' : t(KIND_KEYS[kind])
  }
  const statusText = (action: WalletAction) => { const keys = statusKeys(action.status, action); return keys ? t(keys.label) : action.status }
  const history = useHistory()
  /** What each quick action does: only ever opens a form, a page or the explorer, or copies. */
  const runQuick = (id: QuickAction, action: WalletAction, who: ActionWho) => {
    const payable = who.payable
    switch (id) {
      case 'pay-again': if (payable) history.push(`/dashboard/payments?tab=send&to=${encodeURIComponent(payable.recipient)}&amount=${Math.abs(action.satoshis)}`); break
      case 'save-contact': void saveContactFrom(action, who, chain, path => history.push(path)).then(found => { if (!found) toast.error(t('activity_quick_payer_unknown')) }); break
      case 'open-app': if (who.app) void openUrl(`https://${who.app.domain}`); break
      case 'manage-app': if (who.app) history.push(`/dashboard/manage-app/${encodeURIComponent(who.app.domain)}`); break
      case 'check-again': void overview?.refresh(); break
      case 'woc': if (action.txid) void openUrl(`${wocExplorerBase(chain)}/tx/${action.txid}`); break
      case 'copy': if (action.txid) void copyFromCommand(action.txid, t); break
    }
  }
  const quickLabel = (id: QuickAction, action: WalletAction, who: ActionWho) => {
    const name = whoName(who)
    switch (id) {
      case 'pay-again': return name ? t('activity_quick_pay_again_name', { name }) : t('activity_quick_pay_again')
      case 'save-contact': return who.payerLookup ? t('activity_quick_save_payer') : t('contacts_save_to')
      case 'open-app': return t('activity_quick_open_app', { name: who.app?.name ?? '' })
      case 'manage-app': return t('home_manage_access')
      case 'check-again': return t('activity_v2_check_again')
      case 'woc': return t('activity_v2_whatsonchain')
      case 'copy': return t('a11y_copy_txid')
    }
  }
  /** The keys a focused row answers to, for aria-keyshortcuts. */
  const rowShortcuts = (quick: QuickAction[]) => [quick.includes('copy') ? ariaKeyShortcuts('mod+C', mac) : '', quick.includes('pay-again') ? 'P' : '', quick.includes('save-contact') ? 'S' : '', quick.includes('woc') ? 'O' : ''].filter(Boolean).join(' ')
  // Up and Down move between rows, one Tab stop for the list; Enter opens the row's details.
  const roving = useRovingList(actions.length)
  if (handle) handle.current = {
    focus: () => roving.focusActive(),
    openMenu: () => {
      const element = roving.activeElement(), action = actions[roving.active]
      if (!element || !action) return false
      menu.openFrom(action, element)
      return true
    },
    open: action => setSelected(action),
  }
  // ⌘C on a focused row copies its transaction ID, unless some text is selected to copy instead.
  const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    roving.containerProps.onKeyDown(event)
    if (event.defaultPrevented) return
    // P pays them again, S saves them, O opens the explorer: on the focused row, with no modifier.
    const focused = (event.target as HTMLElement).closest<HTMLElement>(`[${ROVING_ATTR}]`)
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    const letter = ({ p: 'pay-again', s: 'save-contact', o: 'woc' } as Record<string, QuickAction>)[event.key.toLowerCase()]
    if (focused && plain && letter && event.target === focused) {
      const action = actions[Number(focused.getAttribute(ROVING_ATTR))]
      const who = action && whoOf(action)
      if (action && who && quickFor(action, who).includes(letter)) { event.preventDefault(); runQuick(letter, action, who) }
      return
    }
    if (!isCopyShortcut(event, mac)) return
    const row = focused
    const txid = row ? actions[Number(row.getAttribute(ROVING_ATTR))]?.txid : undefined
    if (!txid || window.getSelection()?.toString()) return
    event.preventDefault()
    void copyFromCommand(txid, t)
  }
  if (failed && !actions.length && onRetry) return <LoadFailed headingComponent={headingComponent} title={t('activity_load_failed')} body={t('activity_load_failed_body')} onRetry={onRetry} />
  if (loading && !actions.length && !overview?.actions.length) return <SkeletonRegion label={t('a11y_home_loading_activity')}><SkeletonList count={skeletonRows} /></SkeletonRegion>
  /** One row; `divided`: a hairline under it (not under the last row of a day or of the list). */
  const renderRow = (action: WalletAction, index: number, divided: boolean) => {
      const state = activityState(action.status)
      const who = whoOf(action)
      const quick = quickFor(action, who)
      const keys = rowShortcuts(quick)
      // The row is a grid: the button spans it all (face, words, amount), and the quick actions share
      // the amount's cell, over the button, so they are never inside it (no nested buttons). On hover
      // or focus the amount gives way to them, right-aligned like every row's. Touch keeps the amount.
      return <Box key={`${action.txid}-${index}`} sx={{ position: 'relative', display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', alignItems: 'center',
        '& .row-quick': { opacity: 0, pointerEvents: 'none', transition: 'opacity 120ms ease' },
        '& .row-amount': { transition: 'opacity 120ms ease' },
        ...(quick.length ? { '@media (hover: hover)': { '&:hover .row-quick, &:focus-within .row-quick': { opacity: 1, pointerEvents: 'auto' }, '&:hover .row-amount, &:focus-within .row-amount': { opacity: 0 } } } : {}) }}>
        <Box component="button" onClick={() => setSelected(action)} {...menu.rowProps(action)} {...roving.itemProps(index)} aria-keyshortcuts={keys || undefined}
          sx={{ gridColumn: '1 / -1', gridRow: 1, display: 'grid', gridTemplateColumns: 'subgrid', columnGap: 2, alignItems: 'center', position: 'relative', width: '100%', textAlign: 'left', px: 2, py: 1.75, border: 0, bgcolor: 'transparent', color: 'text.primary', font: 'inherit', cursor: 'pointer', '&:active': { bgcolor: theme => alpha(theme.palette.text.primary, 0.08) }, ...ROVING_ROW_SX, ...(divided ? ROW_DIVIDER_SX : {}) }}>
          <TxFace action={action} who={who} />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" noWrap title={action.description || undefined}>{title(action)}</Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25 }}>
              {/* Show wallet-side submission on outgoing identity payments, without implying pickup. */}
              <Box component="span" sx={state === 'confirmed'
                ? activityKind(action) === 'identity' && action.satoshis < 0 ? { mr: 1 } : visuallyHidden
                : { color: theme => state === 'failed' ? theme.tokens.error : theme.tokens.warning, fontWeight: 600, mr: 1 }}>{statusText(action)}{' '}</Box>
              {/* The person's own note on it (kept on this computer), first on the line, then who or what it was. */}
              {noteOf(action.txid) && <><Box component="span" title={noteOf(action.txid)} sx={{ fontStyle: 'italic', color: 'text.primary' }}><Box component="span" sx={visuallyHidden}>{t('actcon_note_label')}: </Box>{noteOf(action.txid)}</Box><Box component="span" aria-hidden="true" sx={{ mx: 0.75 }}>·</Box></>}
              {/* Who or what it was, in words; the transaction ID is in the details (and ⌘C copies it). */}
              {context(action)}
            </Typography>
          </Box>
          {/* The amount, with its money value under it (or satoshis, when amounts are shown in money).
              Only on mainnet: test coins have no price. Hidden with the amount. Nothing moved: no "0". */}
          {(action.satoshis !== 0 || masked) ? <Stack className="row-amount" alignItems="flex-end" sx={{ textAlign: 'right' }}>
            <Typography variant="subtitle2" component="span"><ActivityAmount action={action} masked={masked} /></Typography>
            {!masked && chain === 'main' && <Typography variant="caption" color="text.secondary" sx={{ mt: 0.25, ...(state === 'failed' ? { textDecoration: 'line-through' } : {}) }}><AmountDisplay counterpart>{Math.abs(action.satoshis)}</AmountDisplay></Typography>}
          </Stack> : (() => {
            // Nothing moved (a collectible, a contact saved…): when it happened in the amount's place,
            // how long ago over the date, as on Home's lists.
            const at = (action.txid ? times?.get(action.txid) : undefined) ?? actionTimeOf(action)
            return at ? <Box component="time" className="row-amount" dateTime={new Date(at).toISOString()} sx={{ textAlign: 'right' }}>
              <Typography variant="subtitle2" component="span" noWrap sx={{ display: 'block' }}>{relativeTime(at, Date.now(), i18n.language)}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25, fontVariantNumeric: 'tabular-nums' }}>{new Date(at).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}</Typography>
            </Box> : <Box />
          })()}
        </Box>
        {quick.length > 0 && <Stack className="row-quick" direction="row" spacing={0.5} sx={{ gridColumn: 3, gridRow: 1, justifySelf: 'end', zIndex: 1, mr: 2, display: { xs: 'none', sm: 'flex' } }}>
          {quick.map(id => <Tooltip key={id} title={quickLabel(id, action, who)} disableInteractive>
            <IconButton size="small" aria-label={quickLabel(id, action, who)} tabIndex={roving.active === index ? 0 : -1} onClick={event => { event.stopPropagation(); runQuick(id, action, who) }}
              sx={{ width: 32, height: 32, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' } }}>
              {QUICK_ICONS[id]}
            </IconButton>
          </Tooltip>)}
        </Stack>}
      </Box>
  }
  // Days, when the wallet said when each action was made; else one run with no headings.
  const groups = times && dayHeadings ? groupByDay(actions, action => (action.txid ? times.get(action.txid) : undefined) ?? actionTimeOf(action)) : []
  const now = Date.now()
  const days = { today: t('actx_today'), yesterday: t('actx_yesterday') }
  const dated = groups.some(group => group.time !== null)
  return <>
    {!actions.length ? empty ?? <EmptyState art={<ActivityArt />} headingComponent={headingComponent} title={t('activity_v2_empty_title')} body={t('activity_v2_empty_body')} action={emptyAction ? { label: t('activity_v2_empty_action'), to: '/dashboard/payments?tab=receive' } : undefined} /> : <Box ref={roving.containerProps.ref} onKeyDown={onListKeyDown} sx={ROVING_LIST_SX}>{dated
      ? groups.map((group, g) => {
        const id = `${dayId}-day-${group.start}`
        // A labelled group, so moving into a new day from the keyboard says which day it is.
        return <Box key={`${group.day}-${group.start}`} role="group" aria-labelledby={id}>
          <Typography id={id} component={headingComponent} variant="subtitle2" sx={{ px: 2, pt: g === 0 ? 2 : 2.5, pb: 0.75, color: 'text.secondary', fontWeight: 600, fontSize: 13, lineHeight: 1.4 }}>
            {group.time !== null ? dayHeading(group.time, now, i18n.language, days) : ''}
          </Typography>
          {group.items.map((action, i) => renderRow(action, group.start + i, i < group.items.length - 1))}
        </Box>
      })
      : actions.map((action, index) => renderRow(action, index, index < actions.length - 1))}</Box>}
    <ActivityDetails action={selected} overview={overview} onClose={() => setSelected(null)} masked={masked} chain={chain} time={selected?.txid ? times?.get(selected.txid) : undefined} />
    <RowMenu menu={menu} label={menu.opened ? t('activity_menu_label', { name: title(menu.opened.item) }) : ''} items={action => [
      ...(action.txid ? [{ label: t('a11y_copy_txid'), icon: <CopyOutlineIcon fontSize="small" />, copy: () => action.txid }] : []),
      ...(action.txid && explorer ? [{ label: t('activity_menu_view_woc'), icon: <OpenOutlineIcon fontSize="small" />, href: `${wocExplorerBase(chain)}/tx/${action.txid}` }] : []),
      { label: t('activity_menu_details'), icon: <ReceiptOutlineIcon fontSize="small" />, onClick: () => setSelected(action) },
    ]} />
  </>
}

export default function Activity() {
  const { t, i18n } = useTranslation()
  const [limit, setLimit] = useState(30)
  const overview = useWalletOverview(limit)
  const { actions, totalActions, loading, error, refresh } = overview
  useWalletRefresh(refresh)
  const [masked, setMasked] = useHideBalance()
  // The search and filter are kept for the session, so coming back to Activity finds them as
  // they were left: per wallet and network, so another wallet, profile or network never opens on them.
  const { chain, activeProfile } = useContext(WalletContext)
  const searchKey = scopedViewKey(VIEW_KEYS.activitySearch, { chain, identityKey: activeProfile?.identityKey })
  const scrollKey = scopedViewKey(VIEW_KEYS.activityScroll, { chain, identityKey: activeProfile?.identityKey })
  const filterKey = scopedViewKey(ACTIVITY_FILTER_VIEW_KEY, { chain, identityKey: activeProfile?.identityKey })
  const [search, setSearchState] = useState(() => readSession(searchKey))
  const [searchFor, setSearchFor] = useState(searchKey)
  if (searchFor !== searchKey) { setSearchFor(searchKey); setSearchState(readSession(searchKey)) }
  const setSearch = (value: string) => { setSearchState(value); writeSession(searchKey, value) }
  const [filter, setFilterState] = useState<ActivityFilter>(() => parseFilter(readSession(filterKey)))
  const [filterFor, setFilterFor] = useState(filterKey)
  if (filterFor !== filterKey) { setFilterFor(filterKey); setFilterState(parseFilter(readSession(filterKey))) }
  const setFilter = (value: ActivityFilter) => { setFilterState(value); writeSession(filterKey, value) }
  // ?filter=pending (from Home's pending line) opens that tab, and ?search=… (from the ⌘K palette)
  // that search, once. A search on its own opens All, so a tab left on Sent can't hide what was asked for;
  // with both, both apply. The Filters sheet's choices stay as they were (their chips show above the list).
  const location = useLocation(), historyNav = useHistory()
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const askedFilter = params.get('filter'), askedSearch = params.get('search')
    if (!askedFilter && askedSearch === null) return
    if (askedSearch !== null) setSearch(askedSearch.slice(0, 200))
    if (askedFilter) setFilter(parseFilter(askedFilter))
    else if (askedSearch) setFilter('all')
    historyNav.replace({ pathname: location.pathname, search: '' })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps
  // ?txid=… (from the tray's recent activity) opens that payment's details once it has loaded.
  const [askedTxid, setAskedTxid] = useState('')
  useEffect(() => {
    const txid = new URLSearchParams(location.search).get('txid')
    if (!txid || !/^[0-9a-f]{64}$/i.test(txid)) return
    setAskedTxid(txid.toLowerCase())
    historyNav.replace({ pathname: location.pathname, search: '' })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps
  // The Filters sheet's choices (status, type, apps, tags, amount, when) are kept on this computer
  // between visits, per wallet and network, until Clear; "Last 7 days" stays relative to today.
  const advancedKey = scopedViewKey(ACTIVITY_ADVANCED_VIEW_KEY, { chain, identityKey: activeProfile?.identityKey })
  const [advanced, setAdvancedState] = useState<AdvancedFilter>(() => parseAdvanced(readLocal(advancedKey)))
  const [advancedFor, setAdvancedFor] = useState(advancedKey)
  if (advancedFor !== advancedKey) { setAdvancedFor(advancedKey); setAdvancedState(parseAdvanced(readLocal(advancedKey))) }
  const setAdvanced = (value: AdvancedFilter) => { setAdvancedState(value); writeChoice(advancedKey, advancedCount(value) ? JSON.stringify(value) : '') }
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersOn = advancedCount(advanced)
  const { recentApps, managers, adminOriginator } = useContext(WalletContext)
  const { onDownloadFile } = useContext(UserContext)
  const times = useActionTimes(actions)
  // When each action was made, for the When filter: the wallet's time for it, else its own time label.
  // Recomputed as the day turns, so "Today" moves with the clock.
  const today = localDay(Date.now())
  const dates = useMemo<ActivityDates<WalletAction>>(() => ({ timeOf: action => (action.txid ? times.get(action.txid) : undefined) ?? actionTimeOf(action), now: Date.now() }), [times, today]) // eslint-disable-line react-hooks/exhaustive-deps
  // What search reads besides the action itself: who it was with (a contact's or an app's name,
  // their key or address), the description in plain words, as the row shows them, and its private note.
  const whoOf = useActionWho()
  const { noteOf, notes } = useActionNotes()
  const describe = (action: WalletAction) => { const known = knownDescriptionKey(action.description); return known ? t(known) : action.description || t(fallbackTitleKey(action)) }
  const statusLabel = (status: string, action: WalletAction) => { const keys = statusKeys(status, action); return keys ? t(keys.label) : '' }
  const searchText = (action: WalletAction) => { const who = whoOf(action); return [whoName(who), who.app?.domain, who.counterparty?.kind === 'txid' ? '' : who.counterparty?.value, who.payable?.recipient, describe(action), noteOf(action.txid)] }
  // Tab counts and the sheet's counts are both of what the other filters leave.
  const advancedOnly = useMemo(() => visibleActivity(actions, 'all', '', undefined, advanced, undefined, dates), [actions, advanced, dates])
  const counts = useMemo(() => countByFilter(advancedOnly), [advancedOnly])
  const tabOnly = useMemo(() => visibleActivity(actions, filter, ''), [actions, filter])
  const options = useMemo(() => filterOptions(tabOnly), [tabOnly])
  // The When choices count what the tab and the sheet's other filters leave; a date leaves out
  // what has no time, and the sheet says so.
  const whenBase = useMemo(() => visibleActivity(tabOnly, 'all', '', undefined, { ...advanced, when: 'any' }), [tabOnly, advanced])
  const whenCounts = useMemo(() => Object.fromEntries(ACTIVITY_WHEN.map(when => [when, whenBase.filter(action => matchesWhen(dates.timeOf(action), when === 'custom' ? advanced : { when, from: null, to: null }, dates.now)).length])) as Record<ActivityWhen, number>, [whenBase, dates, advanced])
  const undatedLeftOut = dateFilterOn(advanced) && whenBase.some(action => dates.timeOf(action) === undefined)
  const filtered = useMemo(() => visibleActivity(actions, filter, search, statusLabel, advanced, searchText, dates), [actions, filter, search, t, advanced, whoOf, notes, dates]) // eslint-disable-line react-hooks/exhaustive-deps
  const failed = !!error && !actions.length
  const firstLoad = loading && !actions.length
  // Try again swaps the error for the skeleton: focus stays on the list rather than falling to the page.
  const list = useRef<HTMLDivElement>(null)
  const retry = () => { list.current?.focus(); void refresh() }
  const rows = useRef<ActivityListHandle | null>(null)
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: () => rows.current?.focus() ?? false })
  useScrollMemory(list, !loading && actions.length > 0, scrollKey)
  const latestTxid = actions.find(action => action.txid)?.txid
  useEffect(() => {
    if (!askedTxid) return
    const action = actions.find(entry => entry.txid === askedTxid)
    if (action && rows.current) { rows.current.open(action); setAskedTxid('') }
    else if (!loading && actions.length) setAskedTxid('') // not among the latest: just the list
  }, [askedTxid, actions, loading])
  const canLoadMore = totalActions > actions.length
  const loadMore = () => setLimit(value => value + 30)
  // Export CSV: what the tab, the search and the filters show, over all of the activity (older
  // activity not loaded yet is read first, so the file never stops at what is on screen).
  const [exporting, setExporting] = useState(false)
  const exportCsv = async () => {
    const wallet = managers.permissionsManager
    if (!wallet || exporting) return
    setExporting(true)
    try {
      const everything = totalActions > actions.length ? (await readRecentActions(wallet, adminOriginator, totalActions)).actions : actions
      const known = new Map(times)
      if (everything.some(action => action.txid && !known.has(action.txid))) {
        try { for (const [txid, time] of await readActionTimes(wallet, adminOriginator, everything.length)) known.set(txid, time) } catch { /* no dates: the Date column stays empty */ }
      }
      const rows = visibleActivity(everything, filter, search, statusLabel, advanced, searchText, { timeOf: action => (action.txid ? known.get(action.txid) : undefined) ?? actionTimeOf(action), now: Date.now() })
      if (!rows.length) { toast.info(t('actx_export_nothing')); return }
      const csvRows: ActivityCsvRow[] = rows.map(action => {
        const who = whoOf(action), cp = who.counterparty
        const statusKey = statusKeys(action.status, action)
        return {
          time: (action.txid ? known.get(action.txid) : undefined) ?? actionTimeOf(action),
          direction: activityDirection(action),
          satoshis: action.satoshis,
          name: who.contact ? whoName(who) : who.app?.name ?? '',
          identityKey: cp?.kind === 'identityKey' ? cp.value : '',
          address: who.payable?.kind === 'address' ? who.payable.recipient : cp?.kind === 'address' ? cp.value : '',
          description: describe(action),
          status: statusKey ? t(statusKey.label) : action.status,
          txid: action.txid ?? '',
        }
      })
      const csv = activityCsv(csvRows, {
        headers: [t('actx_csv_date'), t('actx_csv_direction'), t('actx_csv_amount'), t('actx_csv_counterparty'), t('actx_csv_identity_key'), t('actx_csv_address'), t('actx_csv_description'), t('actx_csv_status'), t('actx_csv_txid')],
        directions: { in: t('actx_csv_in'), out: t('actx_csv_out'), neutral: t('actx_csv_none') },
      })
      await onDownloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), activityCsvFileName(chain, new Date()))
    } catch {
      toast.error(t('actx_export_failed'))
    } finally { setExporting(false) }
  }
  const filterTitles: Record<ActivityFilter, string> = { all: t('activity_v2_cmd_filter_all'), received: t('activity_v2_cmd_filter_received'), sent: t('activity_v2_cmd_filter_sent'), pending: t('activity_v2_cmd_filter_pending') }
  usePageCommands('activity', [
    { id: 'activity.refresh', title: t('cmd_activity_refresh'), section: 'page', icon: RefreshIcon, shortcut: 'mod+R', perform: () => void refresh() },
    { id: 'activity.search', title: t('cmd_activity_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find', 'filter'], perform: () => { searchField.inputRef.current?.focus() } },
    ...(latestTxid ? [{ id: 'activity.copy-txid', title: t('cmd_activity_copy_latest_txid'), section: 'page', icon: CopyOutlineIcon, keywords: ['transaction', 'txid'], perform: () => void copyFromCommand(latestTxid, t) } satisfies Command] : []),
    ...(filtered.length ? [{ id: 'activity.row-actions', title: t('cmd_row_actions'), section: 'page', icon: EllipsisHorizontalIcon, shortcut: 'shift+F10', perform: () => { requestAnimationFrame(() => rows.current?.openMenu()) } } satisfies Command] : []),
    ...(['all', 'received', 'sent', 'pending'] as const).filter(option => option !== filter).map(option => ({ id: `activity.filter-${option}`, title: filterTitles[option], section: 'page', icon: option === 'pending' ? SyncOutlineIcon : FileTrayOutlineIcon, keywords: ['filter', 'show'], perform: () => setFilter(option) } satisfies Command)),
    { id: 'activity.filters', title: t('cmd_activity_filters'), section: 'page', icon: OptionsOutlineIcon, keywords: ['filter', 'status', 'type', 'app', 'tag', 'amount', 'date', 'when'], perform: () => setFiltersOpen(true) },
    ...(filtersOn ? [{ id: 'activity.clear-filters', title: t('activity_filters_clear_all'), section: 'page', icon: CloseIcon, keywords: ['filter', 'reset'], perform: () => setAdvanced(NO_ADVANCED_FILTER) } satisfies Command] : []),
    { id: 'activity.toggle-amounts', title: masked ? t('activity_v2_cmd_show_amounts') : t('activity_v2_cmd_hide_amounts'), section: 'page', icon: masked ? EyeOutlineIcon : EyeOffOutlineIcon, keywords: ['privacy', 'balance', 'hide', 'show'], perform: () => setMasked(!masked) },
    ...(actions.length ? [{ id: 'activity.export-csv', title: t('actx_cmd_export'), section: 'page', icon: DownloadOutlineIcon, keywords: ['csv', 'export', 'download', 'save', 'spreadsheet'], perform: () => void exportCsv() } satisfies Command] : []),
    ...(canLoadMore && !loading ? [{ id: 'activity.load-more', title: t('activity_v2_load_more'), section: 'page', icon: ArrowDownIcon, keywords: ['older', 'more'], perform: loadMore } satisfies Command] : []),
  ], [t, refresh, latestTxid, filtered.length, filter, masked, canLoadMore, loading, filterKey, filtersOn, advancedKey, actions, search, advanced, exporting, times, whoOf, totalActions, notes, dates])

  const narrowed = !!search.trim() || filter !== 'all' || filtersOn > 0
  const announcement = narrowed && !firstLoad && !failed ? t('activity_v2_results', { shown: filtered.length, total: actions.length }) : ''

  // A list reads best when amounts sit near their titles: the page stops at 880px, as Settings does.
  return <Box sx={{ maxWidth: 880 }}>
    {/* Refresh is the header's (⌘R), which reaches this page through useWalletRefresh. */}
    <Stack direction="row" alignItems="flex-start" gap={2} sx={{ mb: 3 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="h1">{t('a11y_page_activity')}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>{t('activity_v2_subtitle')}</Typography>
      </Box>
      {/* Hide amounts lives in the app header, for every page; ⌘K still has it here too. */}
      {actions.length > 0 && <Tooltip title={t('actx_export_hint')} describeChild>
        <Button onClick={() => void exportCsv()} aria-disabled={exporting || undefined} startIcon={<DownloadOutlineIcon />}
          sx={{ flexShrink: 0, mt: 0.5, color: 'text.secondary', fontWeight: 500, borderRadius: 999, px: 1.75, '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
          {exporting ? t('actx_exporting') : t('actx_export')}
        </Button>
      </Tooltip>}
    </Stack>
    {/* A refresh that fails over activity already shown keeps it, with the error above. */}
    {error && !failed && <Alert severity="error" sx={{ mb: 2 }} action={<Button onClick={() => void refresh()}>{t('try_again')}</Button>}>{t('collect_refresh_failed')}</Alert>}
    <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={2} rowGap={1.5} sx={{ mb: 2 }}>
      {/* Filters first, search to their right (same order for the eye and the Tab key). */}
      <ActivityFilters value={filter} onChange={setFilter} counts={counts} showCounts={actions.length > 0} />
      <TextField size="small" type="search" placeholder={t('activity_v2_search_label')} value={search} onChange={event => setSearch(event.target.value)} inputRef={searchField.inputRef} inputProps={{ ...searchField.inputProps, 'aria-label': t('activity_v2_search_label') }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }} sx={expandingSearchSx(280)} />
      <Button onClick={() => setFiltersOpen(true)} aria-haspopup="dialog" aria-label={filtersOn ? t('activity_filters_button_on', { count: filtersOn }) : undefined} startIcon={<OptionsOutlineIcon />}
        sx={{ color: filtersOn ? 'text.primary' : 'text.secondary', fontWeight: filtersOn ? 600 : 500, borderRadius: 999, px: 1.75, bgcolor: theme => filtersOn ? theme.tokens.fillSecondary : 'transparent', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
        {t('activity_filters_button')}{filtersOn > 0 && <Box component="span" aria-hidden="true" sx={{ ml: 1, minWidth: 20, height: 20, px: 0.75, borderRadius: 999, display: 'inline-grid', placeItems: 'center', typography: 'caption', fontWeight: 700, bgcolor: 'text.primary', color: 'background.paper' }}>{filtersOn}</Box>}
      </Button>
    </Stack>
    {/* What the sheet has on, each one removable here; Clear all takes them all off. */}
    {filtersOn > 0 && <Stack component="ul" direction="row" flexWrap="wrap" gap={0.75} aria-label={t('activity_filters_active')} sx={{ listStyle: 'none', p: 0, m: 0, mb: 2, mt: -0.5 }}>
      {[
        ...(dateFilterOn(advanced) ? [{ key: 'when', label: whenChipLabel(advanced, t, i18n.language), next: { ...advanced, when: 'any' as const, from: null, to: null } }] : []),
        ...advanced.states.map(state => ({ key: `s:${state}`, label: t(STATE_LABEL_KEYS[state]), next: { ...advanced, states: advanced.states.filter(item => item !== state) } })),
        ...advanced.kinds.map(kind => ({ key: `k:${kind}`, label: t(KIND_LABEL_KEYS[kind]), next: { ...advanced, kinds: advanced.kinds.filter(item => item !== kind) } })),
        ...advanced.apps.map(app => ({ key: `a:${app}`, label: recentApps.find(item => item.domain.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '') === app)?.name || app, next: { ...advanced, apps: advanced.apps.filter(item => item !== app) } })),
        ...advanced.tags.map(tag => ({ key: `t:${tag}`, label: tagName(tag), next: { ...advanced, tags: advanced.tags.filter(item => item !== tag) } })),
        ...(advanced.min !== null ? [{ key: 'min', label: t('activity_filters_chip_min', { amount: advanced.min.toLocaleString() }), next: { ...advanced, min: null } }] : []),
        ...(advanced.max !== null ? [{ key: 'max', label: t('activity_filters_chip_max', { amount: advanced.max.toLocaleString() }), next: { ...advanced, max: null } }] : []),
      ].map(chip => <Box component="li" key={chip.key}>
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, height: 28, pl: 1.25, pr: 0.25, borderRadius: 999, typography: 'caption', fontWeight: 600, bgcolor: theme => theme.tokens.fillSecondary }}>
          {chip.label}
          <IconButton size="small" aria-label={t('activity_filters_remove', { name: chip.label })} onClick={() => setAdvanced(chip.next)} sx={{ p: 0.5, color: 'text.secondary' }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
        </Box>
      </Box>)}
      <Box component="li"><Button size="small" onClick={() => setAdvanced(NO_ADVANCED_FILTER)} sx={{ height: 28, color: 'text.secondary', borderRadius: 999, px: 1.25 }}>{t('activity_filters_clear_all')}</Button></Box>
    </Stack>}
    <ActivityFilterSheet open={filtersOpen} onClose={() => setFiltersOpen(false)} value={advanced} onChange={setAdvanced} options={options} apps={recentApps} resultCount={filtered.length} loadedCount={actions.length} moreToLoad={canLoadMore} whenCounts={whenCounts} undatedLeftOut={undatedLeftOut} />
    <Box role="status" sx={visuallyHidden}>{announcement}</Box>
    <Paper ref={list} tabIndex={-1} id={ACTIVITY_PANEL_ID} role="tabpanel" aria-labelledby={activityTabId(filter)} sx={{ borderRadius: 4, overflow: 'hidden', outline: 'none' }}>
      <ActivityList actions={filtered} overview={overview} loading={loading} failed={failed && !loading} onRetry={retry} headingComponent="h2" skeletonRows={8} emptyAction handle={rows} masked={masked} times={times} empty={
        filtered.length === 0 && search && !failed && !(loading && !actions.length) ? <Box role="status"><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('activity_v2_no_match')} body={t('actx_no_match_body')} action={{ label: t('activity_v2_clear_search'), onClick: () => { setSearch(''); searchField.inputRef.current?.focus() } }} /></Box>
        : filtered.length === 0 && filtersOn > 0 && !failed && !firstLoad && actions.length > 0 ? <Box role="status"><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('activity_filters_no_match')} body={undatedLeftOut ? t('datetrust_when_undated') : canLoadMore ? t('activity_v2_empty_filter_more') : t('activity_filters_no_match_body')} action={{ label: t('activity_filters_clear_all'), onClick: () => setAdvanced(NO_ADVANCED_FILTER) }} /></Box>
        : filtered.length === 0 && filter !== 'all' && !failed && !firstLoad && actions.length > 0 ? <FilterEmpty filter={filter} more={canLoadMore} onShowAll={() => setFilter('all')} />
        : null
      } />
    </Paper>
    {filtered.length > 0 && <KeyHints canRepeat={!overview.stale && !overview.refreshing && filtered.some(action => action.status === 'completed' && action.satoshis < 0 && activityKind(action) !== 'identity' && !!whoOf(action).payable)} />}
    {canLoadMore && <Stack alignItems="center" gap={1} sx={{ mt: 3 }}>
      <Button color="inherit" onClick={loadMore} disabled={loading} sx={{ px: 2.5, borderRadius: 999, bgcolor: theme => alpha(theme.palette.text.primary, 0.06), '&:hover': { bgcolor: theme => alpha(theme.palette.text.primary, 0.09) } }}>{loading ? t('activity_v2_loading_more') : t('activity_v2_load_more')}</Button>
      <Typography variant="caption" color="text.secondary">{t('activity_v2_loaded_count', { shown: actions.length, total: totalActions })}</Typography>
    </Stack>}
  </Box>
}

/** A filter with nothing in what is loaded: say which kind of empty, and offer the way back. */
function FilterEmpty({ filter, more, onShowAll }: { filter: Exclude<ActivityFilter, 'all'>; more: boolean; onShowAll: () => void }) {
  const { t } = useTranslation()
  const title = { received: t('activity_v2_empty_received'), sent: t('activity_v2_empty_sent'), pending: t('activity_v2_empty_pending') }[filter]
  const body = more ? t('activity_v2_empty_filter_more') : filter === 'pending' ? t('activity_v2_empty_pending_body') : undefined
  return <Box role="status"><EmptyState art={filter === 'pending' ? <HealthyArt /> : <NoMatchArt />} headingComponent="h2" title={title} body={body} action={{ label: t('activity_v2_show_all'), onClick: onShowAll }} /></Box>
}

/** Raycast's footer of keys: visual only, the rows carry aria-keyshortcuts. */
function KeyHints({ canRepeat }: { canRepeat: boolean }) {
  const { t } = useTranslation()
  const hint = (keys: ReactNode, label: string) => <Stack direction="row" alignItems="center" gap={0.75} component="span">{keys}<span>{label}</span></Stack>
  return (
    <Stack direction="row" flexWrap="wrap" justifyContent="center" columnGap={2.5} rowGap={1} aria-hidden="true" sx={{ mt: 1.5, typography: 'caption', color: 'text.secondary', display: { xs: 'none', sm: 'flex' } }}>
      {hint(<Box component="span" sx={{ display: 'inline-flex', gap: 0.5 }}><Kbd>↑</Kbd><Kbd>↓</Kbd></Box>, t('activity_v2_hint_move'))}
      {hint(<ShortcutKeys shortcut="enter" />, t('activity_v2_hint_open'))}
      {hint(<ShortcutKeys shortcut="mod+C" />, t('activity_v2_hint_copy'))}
      {canRepeat && hint(<Kbd>P</Kbd>, t('activity_v2_hint_pay_again'))}
      {hint(<Kbd>S</Kbd>, t('activity_v2_hint_save'))}
      {hint(<ShortcutKeys shortcut="shift+F10" />, t('activity_v2_hint_more'))}
    </Stack>
  )
}

/**
 * Returning to Activity within the session puts the page back where it was scrolled. The
 * position is saved as the page goes, and restored once, when the rows are there to scroll to.
 */
function useScrollMemory(anchor: MutableRefObject<HTMLElement | null>, ready: boolean, key: string) {
  const restored = useRef('')
  useLayoutEffect(() => {
    if (!ready || restored.current === key) return
    restored.current = key
    const saved = Number(readSession(key))
    const scroller = scrollParent(anchor.current)
    if (scroller && saved > 0) scroller.scrollTop = saved
  }, [ready, anchor, key])
  useEffect(() => {
    const scroller = scrollParent(anchor.current)
    if (!scroller) return
    const target: HTMLElement | Window = scroller === document.scrollingElement ? window : scroller
    let frame = 0
    // Nothing is saved until the saved place has been put back, so arriving can't overwrite it.
    const save = () => { if (restored.current !== key) return; cancelAnimationFrame(frame); frame = requestAnimationFrame(() => writeSession(key, String(Math.round(scroller.scrollTop)))) }
    target.addEventListener('scroll', save, { passive: true })
    return () => { cancelAnimationFrame(frame); target.removeEventListener('scroll', save) }
  }, [anchor, ready, key])
}
