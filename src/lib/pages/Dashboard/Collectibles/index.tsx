/**
 * Collectibles: the 1Sat Ordinals and Twetch tokens this wallet holds, in every basket, grouped into collections.
 *
 *   /dashboard/collectibles                 the collections, as cards (cover, name, how many)
 *   /dashboard/collectibles/<collection>    its items, as cards (picture, name, number)
 *   …?item=<txid.vout>                      one item, in a sheet (so it can be linked to)
 *
 * Both lists search and sort; the item sheet browses the list as filtered and sorted. Names come
 * from the chain only. Send and Burn are real transactions, each reviewed first
 * (CollectibleActions.tsx).
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, useHistory, useLocation, useParams } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, IconButton, InputAdornment, Menu, MenuItem, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../../WalletContext'
import { toast, toastCopied } from '../../../utils/toast'
import { EmptyState } from '../../../components/art/EmptyState'
import { CollectiblesArt } from '../../../components/art/CollectiblesArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { SkeletonBlock, SkeletonRegion } from '../../../components/Skeleton'
import { ArrowBackIcon, ChevronDownIcon, EllipsisHorizontalIcon, GridOutlineIcon, ImageOutlineIcon, ListOutlineIcon, RefreshIcon, SearchIcon } from '../../../components/icons'
import type { Chain } from '../../../utils/woc'
import LoadFailed from '../LoadFailed'
import { useRovingList, ROVING_ATTR } from '../useRovingList'
import { expandingSearchSx, useSearchField } from '../useSearchField'
import { readChoice, writeChoice } from '../viewState'
import { readActionTimes } from '../activity/readActionTimes'
import CollectibleImage from './CollectibleImage'
import CollectibleSheet from './CollectibleSheet'
import { BurnCollectibleDialog, SendCollectibleSheet } from './CollectibleActions'
import { COLLECTION_SORTS, ITEM_SORTS, displayName, splitTraits, traitLabel, groupCollections, matchesCollection, matchesItem, sortCollections, sortItems, type Collectible, type Collection, type CollectionSort, type ItemSort } from './collectiblesModel'
import { useCollectibles } from './useCollectibles'
import { relativeTime } from '../Apps/appsModel'
import { isChosenCover, useCoverChoices, withCovers } from './coverChoice'
import ReceiveTwetch from './ReceiveTwetch'
import CoverPicker from './CoverPicker'
import { RowMenu, useRowMenu } from '../RowMenu'

const tint = (amount: number) => (theme: Theme) => alpha(theme.palette.text.primary, amount)
const wash = (amount: number) => (theme: Theme) => `linear-gradient(${alpha(theme.palette.text.primary, amount)}, ${alpha(theme.palette.text.primary, amount)})`
const focusRing = { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: 2 }
/**
 * Light mode: white cards on the light-grey page, held apart by a hairline and a soft shadow; on hover
 * a card lifts (a deeper shadow, a point up) instead of greying, which would sink it into the page.
 * Dark mode: cards are told apart by fill, and a hover brightens them.
 */
const CARD_REST_LIGHT = '0 0 0 1px rgba(17,17,17,0.06), 0 1px 2px rgba(17,17,17,0.05)'
const CARD_HOVER_LIGHT = '0 0 0 1px rgba(17,17,17,0.08), 0 6px 16px -4px rgba(17,17,17,0.14), 0 2px 4px rgba(17,17,17,0.05)'
const CARD_SX = {
  display: 'block', width: '100%', textAlign: 'left', borderRadius: 4, overflow: 'hidden', bgcolor: 'background.paper', p: 1.25,
  boxShadow: (theme: Theme) => theme.palette.mode === 'light' ? CARD_REST_LIGHT : 'none',
  transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease, background-image 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
  '&:hover': (theme: Theme) => theme.palette.mode === 'light'
    ? { boxShadow: CARD_HOVER_LIGHT, transform: 'translateY(-2px)' }
    : { backgroundImage: wash(0.06)(theme) },
  '&:active': (theme: Theme) => theme.palette.mode === 'light'
    ? { boxShadow: CARD_REST_LIGHT, transform: 'none', backgroundImage: wash(0.03)(theme) }
    : { backgroundImage: wash(0.1)(theme) },
  '&.Mui-focusVisible': focusRing,
} as const
const COLLECTIONS_GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 2 } as const
const ITEMS_GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(156px, 1fr))', gap: 1.5 } as const
const GRID_QUIET_SX = { [`&:has([${ROVING_ATTR}]:focus-visible) [${ROVING_ATTR}]:hover:not(:focus-visible)`]: { backgroundImage: 'none', transform: 'none', boxShadow: (theme: Theme) => theme.palette.mode === 'light' ? CARD_REST_LIGHT : 'none' } } as const
const filterChipSx = { flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 32, px: 1.5, borderRadius: 999, typography: 'body2', fontWeight: 500, color: 'text.secondary', bgcolor: tint(0.04), '&:hover': { bgcolor: tint(0.07), color: 'text.primary' }, '&.Mui-focusVisible': focusRing } as const
const SORT_KEYS = { collections: 'view.collectibles.sort', items: 'view.collectibles.itemSort' }
/** Cards or a list: remembered across launches, for the collections and for a collection's items separately. */
const LAYOUT_KEYS = { collections: 'view.collectibles.layout', items: 'view.collectibles.itemLayout' }
const LAYOUTS = ['cards', 'list'] as const
/** List view: one row per collection or item, on one surface with hairlines between. */
const LIST_SX = { display: 'flex', flexDirection: 'column', bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden',
  '& > li + li': { borderTop: (theme: Theme) => `1px solid ${theme.tokens.hairline}` } } as const
const ROW_SX = {
  display: 'flex', alignItems: 'center', gap: 1.5, width: '100%', textAlign: 'start', px: 2, py: 1.25, paddingInlineEnd: 7,
  transition: 'background-color 120ms', '&:hover': { bgcolor: (theme: Theme) => theme.tokens.fillTertiary },
  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: -2 },
} as const

export default function Collectibles() {
  const { t, i18n } = useTranslation()
  const { collectionId } = useParams<{ collectionId?: string }>()
  const history = useHistory()
  const location = useLocation()
  const { useRemoteStorage, activeProfile } = useContext(WalletContext)
  const data = useCollectibles()
  const chain = data.chain as Chain
  const locale = i18n.language
  const numbers = useMemo(() => new Intl.NumberFormat(locale), [locale])
  const rtl = i18n.dir?.(locale) === 'rtl'
  /** Names (often Latin) laid out by their own direction, so a cut in a right-to-left page loses their end, not their start. */
  const nameSx = { textAlign: rtl ? 'right' : 'left' } as const

  // Covers you chose (one of your items per collection) replace the usual ones everywhere.
  const { choices: coverChoices, setCover } = useCoverChoices(chain)
  const collections = useMemo(() => withCovers(groupCollections(data.items, locale), chain, coverChoices), [data.items, locale, chain, coverChoices])
  const cardMenu = useRowMenu<Collection>()
  const [coverFor, setCoverFor] = useState<Collection | null>(null)
  const itemMenu = useRowMenu<Collectible>()
  /** an item that has a picture and isn't its collection's cover yet can be made it */
  const canApplyCover = (item: Collectible) => (item.picture.kind === 'inline' || item.picture.kind === 'b')
    && collections.find(row => row.id === item.collectionId)?.cover?.outpoint !== item.outpoint
  const applyCover = (item: Collectible) => { setCover(item.collectionId, item.outpoint); toast.success(t('collect_cover_applied', { name: item.collectionName })) }
  const collection = collectionId ? collections.find(row => row.id === collectionId) : undefined

  const [search, setSearch] = useState('')
  // A new place starts with an empty search.
  useEffect(() => { setSearch('') }, [collectionId])
  const [collectionSort, setCollectionSort] = useState<CollectionSort>(() => readChoice(SORT_KEYS.collections, COLLECTION_SORTS, 'name'))
  const [itemSort, setItemSort] = useState<ItemSort>(() => readChoice(SORT_KEYS.items, ITEM_SORTS, 'number'))
  const [collectionLayout, setCollectionLayout] = useState<typeof LAYOUTS[number]>(() => readChoice(LAYOUT_KEYS.collections, LAYOUTS, 'cards'))
  const [itemLayout, setItemLayout] = useState<typeof LAYOUTS[number]>(() => readChoice(LAYOUT_KEYS.items, LAYOUTS, 'cards'))
  const layout = collectionId ? itemLayout : collectionLayout
  const setLayout = (value: typeof LAYOUTS[number]) => {
    if (collectionId) { setItemLayout(value); writeChoice(LAYOUT_KEYS.items, value) } else { setCollectionLayout(value); writeChoice(LAYOUT_KEYS.collections, value) }
  }
  const asList = layout === 'list'
  const [sortMenu, setSortMenu] = useState<HTMLElement | null>(null)

  const shownCollections = useMemo(() => sortCollections(collections.filter(row => matchesCollection(row, search)), collectionSort, locale), [collections, search, collectionSort, locale])
  const shownItems = useMemo(() => collection ? sortItems(collection.items.filter(item => matchesItem(item, search)), itemSort, locale) : [], [collection, search, itemSort, locale])

  // ?item=<outpoint>: the open sheet. It browses what the page shows (or the whole collection when a search hides it).
  const params = new URLSearchParams(location.search)
  const itemParam = params.get('item')
  const browseList = useMemo(() => {
    if (!itemParam) return shownItems
    if (shownItems.some(item => item.outpoint === itemParam)) return shownItems
    const owner = collections.find(row => row.items.some(item => item.outpoint === itemParam))
    return owner ? sortItems(owner.items, itemSort, locale) : []
  }, [itemParam, shownItems, collections, itemSort, locale])
  const setItemParam = useCallback((outpoint: string | null, replace = false) => {
    const next = new URLSearchParams(history.location.search)
    if (outpoint) next.set('item', outpoint); else next.delete('item')
    const target = { pathname: history.location.pathname, search: next.toString() ? `?${next}` : '' }
    if (replace) history.replace(target); else history.push(target)
  }, [history])

  // When this wallet got each item: the newest actions' times (one read per visit).
  const [times, setTimes] = useState<ReadonlyMap<string, number>>(new Map())
  useEffect(() => {
    if (!data.wallet || !data.loaded) return
    let alive = true
    readActionTimes(data.wallet, data.originator, 2000).then(map => { if (alive) setTimes(map) }, () => {})
    return () => { alive = false }
  }, [data.wallet, data.originator, data.loaded, data.items])

  const [sending, setSending] = useState<Collectible | null>(null)
  const [burning, setBurning] = useState<Collectible | null>(null)
  /** After a send or burn: the item has gone, so the sheet moves on to its neighbour (or closes). */
  const afterMove = (item: Collectible) => {
    const index = browseList.findIndex(row => row.outpoint === item.outpoint)
    const neighbour = browseList[index + 1] ?? browseList[index - 1]
    setSending(null); setBurning(null)
    setItemParam(neighbour && neighbour.outpoint !== item.outpoint ? neighbour.outpoint : null, true)
    void data.reload()
  }

  // Keyboard: one Tab stop per grid, arrows move, Enter opens.
  const count = collection ? shownItems.length : shownCollections.length
  const roving = useRovingList(count, { grid: true })
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: roving.focusActive })
  // Back from the sheet: focus returns to the card it was opened from.
  const lastOpened = useRef<string | null>(null)
  useEffect(() => {
    if (itemParam || !lastOpened.current) return
    const card = document.querySelector<HTMLElement>(`[data-outpoint="${CSS.escape(lastOpened.current)}"]`)
    lastOpened.current = null
    card?.focus()
  }, [itemParam])

  const firstLoad = !data.loaded && (data.loading || !data.error)
  const sorts = collection ? ITEM_SORTS : COLLECTION_SORTS
  const sort = collection ? itemSort : collectionSort
  const setSort = (value: string) => {
    if (collection) { setItemSort(value as ItemSort); writeChoice(SORT_KEYS.items, value) } else { setCollectionSort(value as CollectionSort); writeChoice(SORT_KEYS.collections, value) }
    setSortMenu(null)
  }
  const searchLabel = collection ? t('collect_search_items') : t('collect_search_collections')

  const toolbar = <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 3, minHeight: 48 }}>
    {/* At a glance, as a marketplace's header strip: how many collections, how many items. */}
    {!collection && data.loaded && data.items.length > 0 && <Stack direction="row" gap={3} sx={{ mr: 'auto' }} component="dl">
      {[[t('collect_stat_collections'), collections.length], [t('collect_stat_items'), data.items.length]].map(([label, value]) => <Box key={label as string} sx={{ m: 0 }}>
        <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
        <Typography component="dd" variant="h5" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{numbers.format(value as number)}</Typography>
      </Box>)}
    </Stack>}
    <TextField size="small" type="search" placeholder={searchLabel} value={search} onChange={event => setSearch(event.target.value)} inputRef={searchField.inputRef}
      inputProps={{ ...searchField.inputProps, 'aria-label': searchLabel }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon sx={{ fontSize: 20 }} aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }}
      sx={expandingSearchSx(320)} />
    <ButtonBase aria-haspopup="menu" aria-expanded={!!sortMenu} aria-label={t('collect_sort_label', { sort: t(`collect_sort_${sort}`) })} onClick={event => setSortMenu(event.currentTarget)} sx={filterChipSx}>
      {t(`collect_sort_${sort}`)}<ChevronDownIcon aria-hidden="true" sx={{ fontSize: 15 }} />
    </ButtonBase>
    {/* Cards or a list */}
    <Stack direction="row" role="group" aria-label={t('collect_view_label')} sx={{ flexShrink: 0, p: 0.25, borderRadius: 999, bgcolor: tint(0.04) }}>
      {([['cards', GridOutlineIcon, t('collect_view_cards')], ['list', ListOutlineIcon, t('collect_view_list')]] as const).map(([value, Icon, label]) =>
        <Tooltip key={value} title={label}>
          <IconButton onClick={() => setLayout(value)} aria-pressed={layout === value} aria-label={label}
            sx={{ width: 32, height: 32, borderRadius: 999, color: layout === value ? 'text.primary' : 'text.secondary',
              bgcolor: layout === value ? 'background.paper' : 'transparent', boxShadow: layout === value ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
              '&:hover': { bgcolor: layout === value ? 'background.paper' : tint(0.06) } }}>
            <Icon sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>)}
    </Stack>
    <Menu anchorEl={sortMenu} open={!!sortMenu} onClose={() => setSortMenu(null)}>
      {sorts.map(value => <MenuItem key={value} selected={value === sort} onClick={() => setSort(value)}>{t(`collect_sort_${value}`)}</MenuItem>)}
    </Menu>
  </Stack>

  /** List rows: when something arrived, at the row's end (how long ago, over the date), as on Home. */
  const arrived = (at: number | undefined) => at ? <Box component="time" dateTime={new Date(at).toISOString()} sx={{ flexShrink: 0, textAlign: 'end' }}>
    <Typography variant="body2" component="span" noWrap sx={{ display: 'block', fontWeight: 500 }}>{relativeTime(at, Date.now(), locale)}</Typography>
    <Typography variant="caption" component="span" color="text.secondary" noWrap sx={{ display: 'block', fontVariantNumeric: 'tabular-nums' }}>{new Date(at).toLocaleDateString(locale, { dateStyle: 'medium' })}</Typography>
  </Box> : null

  const collectionCard = (row: Collection, index: number) => asList
    ? <ButtonBase key={row.id} component={RouterLink} to={`/dashboard/collectibles/${row.id}`} {...roving.itemProps(index)}
        aria-label={t('collect_collection_card', { name: row.name, count: row.items.length })} sx={ROW_SX}>
        <Box sx={{ width: 48, flexShrink: 0 }}><CollectibleImage item={row.cover} chain={chain} radius={10} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle2" component="h2" noWrap title={row.name} dir="auto" sx={nameSx}>{row.name}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('collect_items_count', { count: row.items.length, n: numbers.format(row.items.length) })}</Typography>
        </Box>
        {/* when its newest item arrived */}
        {arrived(Math.max(0, ...row.items.map(item => times.get(item.txid) ?? 0)))}
      </ButtonBase>
    : <ButtonBase key={row.id} component={RouterLink} to={`/dashboard/collectibles/${row.id}`} {...roving.itemProps(index)}
    aria-label={t('collect_collection_card', { name: row.name, count: row.items.length })} sx={{ ...CARD_SX, height: '100%' }}>
    <CollectibleImage item={row.cover} chain={chain} radius={12} />
    <Box sx={{ px: 0.75, pt: 1.25, pb: 0.5 }}>
      <Typography variant="subtitle1" component="h2" title={row.name} dir="auto"
        sx={{ ...nameSx, fontWeight: 600, lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', textWrap: 'balance' }}>{row.name}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('collect_items_count', { count: row.items.length, n: numbers.format(row.items.length) })}</Typography>
    </Box>
  </ButtonBase>

  const itemCard = (item: Collectible, index: number) => asList
    ? <ButtonBase key={item.outpoint} data-outpoint={item.outpoint} {...roving.itemProps(index)}
        onClick={() => { lastOpened.current = item.outpoint; setItemParam(item.outpoint) }} aria-haspopup="dialog" sx={ROW_SX}>
        <Box sx={{ width: 44, flexShrink: 0 }}><CollectibleImage item={item} chain={chain} radius={8} /></Box>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="subtitle2" component="span" noWrap title={item.name} dir="auto" sx={{ ...nameSx, display: 'block' }}>{displayName(item)}</Typography>
          {/* what describes it: the first two traits (not one that only repeats its number) */}
          <Typography variant="caption" component="span" color="text.secondary" noWrap dir="auto" sx={{ ...nameSx, display: 'block' }}>
            {splitTraits(item.traits).described.filter(([, value]) => item.number === undefined || value.trim() !== String(item.number)).slice(0, 2).map(([key, value]) => `${traitLabel(key)} ${value}`).join(' · ')}
          </Typography>
        </Box>
        {/* its number, as a badge as tall as the two lines beside it */}
        {item.number !== undefined && <Box component="span" sx={{ flexShrink: 0, alignSelf: 'stretch', display: 'grid', placeItems: 'center', minWidth: 44, px: 1.25, my: 0.25, borderRadius: 2.5,
          bgcolor: tint(0.06), typography: 'subtitle1', fontWeight: 600, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>#{numbers.format(item.number)}</Box>}
        {arrived(times.get(item.txid))}
      </ButtonBase>
    : <ButtonBase key={item.outpoint} data-outpoint={item.outpoint} {...roving.itemProps(index)}
    onClick={() => { lastOpened.current = item.outpoint; setItemParam(item.outpoint) }} aria-haspopup="dialog" sx={{ ...CARD_SX, p: 1 }}>
    <CollectibleImage item={item} chain={chain} radius={10} />
    <Box sx={{ px: 0.5, pt: 1, pb: 0.25, minWidth: 0 }}>
      <Typography variant="body2" component="span" noWrap title={item.name} dir="auto" sx={{ ...nameSx, display: 'block', fontWeight: 600 }}>{displayName(item)}</Typography>
      {item.number !== undefined && <Typography variant="caption" component="span" color="text.secondary" sx={{ display: 'block', fontVariantNumeric: 'tabular-nums' }}>#{numbers.format(item.number)}</Typography>}
    </Box>
  </ButtonBase>

  const notices = <>
    {data.received > 0 && <Alert severity="success" sx={{ mb: 3 }} onClose={data.clearReceived}>{t('collect_received', { count: data.received })}</Alert>}
    {data.pending.length > 0 && <Alert severity="warning" sx={{ mb: 3 }} action={data.inbox ? <Button size="small" color="inherit" onClick={() => void data.retryPending()}>{t('try_again')}</Button> : undefined}>{t('collect_pending', { count: data.pending.length })}</Alert>}
    {data.loaded && data.failed.length > 0 && <Alert severity="info" sx={{ mb: 3 }} action={<Button size="small" color="inherit" onClick={() => void data.reload()} disabled={data.loading}>{t('try_again')}</Button>}>{t('collect_partial', { count: data.failed.length })}</Alert>}
    {data.loaded && data.error && <Alert severity="info" sx={{ mb: 3 }} action={<Button size="small" color="inherit" onClick={() => void data.reload()} disabled={data.loading}>{t('try_again')}</Button>}>{t('collect_refresh_failed')}</Alert>}
  </>

  let body
  if (firstLoad) body = <SkeletonRegion label={t('collect_loading')}><GridSkeleton items={!!collectionId} /></SkeletonRegion>
  else if (!data.loaded && data.error) body = <Paper sx={{ borderRadius: 4 }}><LoadFailed headingComponent="h2" title={t('collect_load_failed')} body={t('collect_load_failed_body')} onRetry={() => void data.reload()} /></Paper>
  // None yet: the one thing to do is share your identifier (collectibles sent to it arrive here). Without
  // deliveries set up, nothing can arrive that way: the way to set them up instead.
  else if (!data.items.length) body = <Paper sx={{ borderRadius: 4 }}><EmptyState art={<CollectiblesArt />} headingComponent="h2" title={t('collect_empty_title')}
    body={data.inbox ? t('collect_empty_body_share') : t('collect_empty_body_no_inbox')}
    action={data.inbox
      ? (activeProfile?.identityKey ? { label: t('collect_empty_copy_identifier'), onClick: () => { navigator.clipboard.writeText(activeProfile.identityKey!).then(() => toastCopied(true, t), () => toastCopied(false, t)) } } : undefined)
      : { label: t('wallet_settings_title'), to: '/dashboard/wallet-settings' }} /></Paper>
  else if (collectionId && !collection) body = <Paper sx={{ borderRadius: 4 }}><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('collect_collection_gone')} body={t('collect_collection_gone_body')} action={{ label: t('collect_all_collections'), to: '/dashboard/collectibles' }} /></Paper>
  else if (!count) body = <Paper sx={{ borderRadius: 4 }}><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('collect_no_match')} body={t('collect_no_match_body')} action={{ label: t('collect_clear_search'), onClick: () => setSearch('') }} /></Paper>
  else body = <Box component="ul" {...roving.containerProps} aria-label={collection ? t('collect_items_list', { name: collection.name }) : t('collect_collections_list')}
    sx={{ ...(asList ? LIST_SX : collection ? ITEMS_GRID : COLLECTIONS_GRID), ...GRID_QUIET_SX, listStyle: 'none', p: 0, m: 0 }}>
    {collection ? shownItems.map((item, index) => <Box component="li" key={item.outpoint} {...itemMenu.rowProps(item)}
        sx={{ minWidth: 0, position: 'relative', '&:hover .card-more, &:focus-within .card-more': { opacity: 1 } }}>
        {itemCard(item, index)}
        {canApplyCover(item) && <Tooltip title={t('collect_more_actions')}>
          <IconButton className="card-more" tabIndex={-1} aria-label={t('collect_more_actions_for', { name: displayName(item) })} aria-haspopup="menu" aria-expanded={itemMenu.opened?.item === item}
            onClick={event => itemMenu.openFrom(item, event.currentTarget)}
            sx={{ position: 'absolute', ...(asList ? { top: '50%', insetInlineEnd: 12, transform: 'translateY(-50%)' } : { bottom: 8, insetInlineEnd: 8 }), width: 30, height: 30, opacity: itemMenu.opened?.item === item ? 1 : 0, transition: 'opacity 120ms',
              bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill }, '@media (hover: none)': { opacity: 1 } }}>
            <EllipsisHorizontalIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>}
      </Box>)
      : shownCollections.map((row, index) => <Box component="li" key={row.id} {...cardMenu.rowProps(row)}
        sx={{ minWidth: 0, position: 'relative', '&:hover .card-more, &:focus-within .card-more': { opacity: 1 } }}>
        {collectionCard(row, index)}
        {/* More (…), at the card's bottom corner on hover; from the keyboard, Shift+F10 or the menu key on the card */}
        <Tooltip title={t('collect_more_actions')}>
          <IconButton className="card-more" tabIndex={-1} aria-label={t('collect_more_actions_for', { name: row.name })} aria-haspopup="menu" aria-expanded={cardMenu.opened?.item === row}
            onClick={event => cardMenu.openFrom(row, event.currentTarget)}
            sx={{ position: 'absolute', ...(asList ? { top: '50%', insetInlineEnd: 12, transform: 'translateY(-50%)' } : { bottom: 10, insetInlineEnd: 10 }), width: 34, height: 34, opacity: cardMenu.opened?.item === row ? 1 : 0, transition: 'opacity 120ms',
              bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill }, '@media (hover: none)': { opacity: 1 } }}>
            <EllipsisHorizontalIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      </Box>)}
  </Box>

  const sheetItem = browseList.find(item => item.outpoint === itemParam)
  return <Box>
    {collectionId
      ? <>
          <Button component={RouterLink} to="/dashboard/collectibles" startIcon={<ArrowBackIcon sx={rtl ? { transform: 'scaleX(-1)' } : undefined} />} size="small" sx={{ color: 'text.secondary', marginInlineStart: -1, mb: 1, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } }}>{t('collect_all_collections')}</Button>
          <Typography variant="h1" dir="auto" sx={{ ...nameSx, overflowWrap: 'anywhere' }}>{collection?.name ?? t('collect_title')}</Typography>
          <Typography color="text.secondary" sx={{ mt: 1, mb: 4, fontVariantNumeric: 'tabular-nums' }}>{collection ? t('collect_items_count', { count: collection.items.length, n: numbers.format(collection.items.length) }) : ' '}</Typography>
        </>
      : <>
          <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={2}>
            <Typography variant="h1">{t('collect_title')}</Typography>
            {chain === 'main' && data.wallet && <ReceiveTwetch key={activeProfile?.identityKey} wallet={data.wallet} originator={data.originator} reload={data.reload} />}
          </Stack>
          <Typography color="text.secondary" sx={{ mt: 1, mb: 4, maxWidth: '60ch' }}>{t('collect_subtitle')}</Typography>
        </>}
    {notices}
    {(data.items.length > 0 && (!collectionId || collection)) && toolbar}
    <Box role="status" sx={visuallyHidden}>{search && data.loaded ? t('collect_results', { count }) : ''}</Box>
    {body}

    <RowMenu menu={cardMenu} label={cardMenu.opened ? t('collect_more_actions_for', { name: cardMenu.opened.item.name }) : ''} items={row => [
      { label: t('collect_choose_cover'), icon: <ImageOutlineIcon fontSize="small" />, onClick: () => setCoverFor(row) },
      ...(isChosenCover(row, chain, coverChoices) ? [{ label: t('collect_reset_cover'), icon: <RefreshIcon fontSize="small" />, onClick: () => setCover(row.id, null) }] : []),
    ]} />
    <RowMenu menu={itemMenu} label={itemMenu.opened ? t('collect_more_actions_for', { name: displayName(itemMenu.opened.item) }) : ''} items={item => canApplyCover(item)
      ? [{ label: t('collect_apply_cover'), icon: <ImageOutlineIcon fontSize="small" />, onClick: () => applyCover(item) }] : []} />
    <CoverPicker collection={coverFor ? collections.find(row => row.id === coverFor.id) ?? null : null} chain={chain} custom={!!coverFor && isChosenCover(coverFor, chain, coverChoices)}
      onPick={outpoint => { if (coverFor) setCover(coverFor.id, outpoint); setCoverFor(null) }}
      onReset={() => { if (coverFor) setCover(coverFor.id, null); setCoverFor(null) }}
      onClose={() => setCoverFor(null)} />
    <CollectibleSheet list={browseList} outpoint={itemParam} total={browseList.length} chain={chain} receivedAt={sheetItem ? times.get(sheetItem.txid) : undefined}
      busy={false} paused={!!sending || !!burning}
      onBrowse={outpoint => { lastOpened.current = outpoint; setItemParam(outpoint, true) }}
      onClose={() => setItemParam(null)}
      onSend={setSending} onBurn={setBurning}
      collectionHref={item => `/dashboard/collectibles/${item.collectionId}`}
      collectionCover={item => collections.find(row => row.id === item.collectionId)?.cover}
      canApplyCover={canApplyCover} onApplyCover={applyCover} />
    <SendCollectibleSheet item={sending} chain={chain} wallet={data.wallet} originator={data.originator} inbox={data.inbox} remoteStorage={!!useRemoteStorage}
      onClose={() => setSending(null)} onSent={afterMove} addPending={data.addPending} />
    <BurnCollectibleDialog item={burning} chain={chain} wallet={data.wallet} originator={data.originator} remoteStorage={!!useRemoteStorage}
      onClose={() => setBurning(null)} onBurned={afterMove} />
  </Box>
}

/** Cards as they'll look while the wallet is read: a square picture, a name line, a count or number line. */
function GridSkeleton({ items }: { items: boolean }) {
  const widths = ['72%', '58%', '80%', '64%', '50%', '76%', '60%', '68%']
  return <Box aria-hidden="true" sx={items ? ITEMS_GRID : COLLECTIONS_GRID}>
    {Array.from({ length: items ? 12 : 8 }, (_, index) => <Box key={index} sx={{ ...CARD_SX, p: items ? 1 : 1.25, '&:hover': {}, '&:active': {} }}>
      <SkeletonBlock width="100%" height={0} radius={items ? 10 : 12} sx={{ height: 'auto', aspectRatio: '1 / 1' }} />
      <Stack gap={1} sx={{ px: 0.75, pt: 1.5, pb: 0.5 }}>
        <SkeletonBlock width={widths[index % widths.length]} height={items ? 12 : 14} />
        <SkeletonBlock width={items ? 36 : 64} height={10} />
      </Stack>
    </Box>)}
  </Box>
}
