/**
 * One collectible, in a bottom sheet that scrolls: a browse bar (Previous, its name and "3 of
 * 919", Next, Close) stays at the top, and a row of actions (Send, Burn, View on chain) stays
 * docked at the bottom, with the rest scrolling between them: the picture (flat, or a 3D card)
 * and beside it the collection, the name, the details, its traits and its history in this wallet.
 * On narrow windows the name comes first, then a picture no taller than half the window, then
 * the rest.
 *
 * ← and → browse the list it was opened from (the filtered, sorted one), by where things are on
 * screen: in a right-to-left language Previous is on the right, so → goes back. Esc closes.
 */
import { useContext, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, Collapse, IconButton, Link, ListItemIcon, Menu, MenuItem, Stack, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { CheckmarkIcon, ChevronDownIcon, DownloadOutlineIcon, ImageOutlineIcon, EllipsisHorizontalIcon, LayersOutlineIcon, TimeOutlineIcon, CubeOutlineIcon, SyncOutlineIcon, ChevronBackIcon, ChevronForwardIcon, CloseIcon, CopyOutlineIcon, FlameOutlineIcon, OpenOutlineIcon, PaperPlaneOutlineIcon } from '../../../components/icons'
import { toast, toastCopied } from '../../../utils/toast'
import { isTypingTarget } from '../../../components/shell/shortcuts'
import { wocExplorerBase, type Chain } from '../../../utils/woc'
import CollectibleImage from './CollectibleImage'
import CollectibleCard3D, { type CardHandle } from './CollectibleCard3D'
import { readChoice, writeChoice } from '../viewState'
import { frequency, stats, rarestFirst } from './twetch'
import { useIssuedAt } from './issuedAt'
import { browse, displayName, shortId, shortLocation, splitTraits, traitLabel, traitSize, type Collectible, type TraitValue } from './collectiblesModel'
import { identityName } from '../../../utils/identityNames'
import { WalletContext } from '../../../WalletContext'
import { UserContext } from '../../../UserContext'
import { usePicture } from './collectiblesArt'

const tint = (amount: number) => (theme: any) => alpha(theme.palette.text.primary, amount)
/** Icon and label spaced with a gap, so the space is right in both reading directions (MUI's startIcon margins are physical). */
const ICON_GAP = { gap: 1, '& .MuiButton-startIcon': { m: 0 } } as const
/** A trait's value, sized by its length (see traitSize): short ones big and light, long ones at reading size. */
const TRAIT_VALUE_SX = {
  big: { fontSize: 32, fontWeight: 300, lineHeight: 1.1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums', mt: 0.25 },
  medium: { fontSize: 22, fontWeight: 400, lineHeight: 1.2, letterSpacing: '-0.01em', mt: 0.25 },
  normal: { fontSize: 15, fontWeight: 600, lineHeight: 1.4 },
} as const

/** Section headings: small and quiet, so the item's own name leads. */
const SECTION_SX = { typography: 'caption', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.5 } as const
const TONAL = { ...ICON_GAP, borderRadius: 999, px: 2, fontWeight: 600, color: 'text.primary', bgcolor: tint(0.07), '&:hover': { bgcolor: tint(0.12) } } as const

/**
 * Copy, with one piece of feedback: the toast every copy in the app gives (and the icon turning
 * into a check). The tooltip keeps naming the button instead of also saying "Copied".
 */
function CopyLocation({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); toastCopied(true, t) } catch { toastCopied(false, t) }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  return <Tooltip title={label}>
    <IconButton size="small" onClick={() => void copy()} aria-label={label}>
      {copied ? <CheckmarkIcon fontSize="inherit" sx={{ color: 'success.main', fontSize: 18 }} /> : <CopyOutlineIcon fontSize="inherit" sx={{ fontSize: 18 }} />}
    </IconButton>
  </Tooltip>
}

/** The picture as a flat image or a 3D card: remembered, so 3D stays on until it's turned off. */
const DISPLAY_KEY = 'view.collectibles.display'
const DISPLAYS = ['flat', '3d'] as const

/**
 * A section of the sheet that opens and closes from its heading (a button inside the heading, so
 * it stays a heading for screen readers). Open or closed is remembered on this computer, per section.
 */
const SECTIONS = ['open', 'closed'] as const
function Section({ id, title, defaultOpen = true, children }: { id: string; title: string; defaultOpen?: boolean; children: ReactNode }) {
  const key = `view.collectibles.section.${id}`
  const [open, setOpen] = useState(() => readChoice(key, SECTIONS, defaultOpen ? 'open' : 'closed') === 'open')
  const panelId = useId()
  const toggle = () => { setOpen(!open); writeChoice(key, open ? 'closed' : 'open') }
  return <Box component="section" sx={{ '& + &': { mt: 2.5 } }}>
    <Typography component="h3" sx={{ m: 0 }}>
      <ButtonBase onClick={toggle} aria-expanded={open} aria-controls={panelId}
        sx={{ ...SECTION_SX, mb: 0, width: '100%', justifyContent: 'space-between', py: 1, borderRadius: 1.5, textAlign: 'start', '&:hover': { color: 'text.primary' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: (theme: any) => theme.tokens.focusRing, outlineOffset: 2 } }}>
        {title}
        <ChevronDownIcon aria-hidden="true" sx={{ fontSize: 16, transition: 'transform 200ms ease', transform: open ? 'rotate(180deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
      </ButtonBase>
    </Typography>
    <Collapse in={open} id={panelId} timeout={{ enter: 220, exit: 180 }}>
      <Box sx={{ pt: 0.5, pb: 1 }}>{children}</Box>
    </Collapse>
  </Box>
}

const MONO = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13, fontVariantNumeric: 'tabular-nums' } as const

/**
 * A trait that's a reference rather than a description, in Details: shortened (the whole value on
 * hover and in the copy button) and, where it points somewhere, a link: a transaction to the
 * explorer, an outpoint to that collectible when it's in this list (else the explorer), a public
 * key to the name it's known by, a web address to the site.
 */
function RefValue({ value, kind, label, explorer, list, onBrowse }: {
  value: string; kind: TraitValue; label: string; explorer: string
  list: Collectible[]; onBrowse: (outpoint: string) => void
}) {
  const { t } = useTranslation()
  const { managers, adminOriginator } = useContext(WalletContext)
  const [name, setName] = useState('')
  useEffect(() => {
    setName('')
    if (kind.kind !== 'pubkey') return
    let alive = true
    void identityName(managers.permissionsManager as any, adminOriginator, kind.key).then(found => { if (alive) setName(found) })
    return () => { alive = false }
  }, [kind, managers.permissionsManager, adminOriginator])

  const short = <Box component="span" title={value} sx={MONO}>{shortId(value)}</Box>
  const outside = (href: string, children: ReactNode) => <Link href={href} target="_blank" rel="noopener noreferrer" underline="hover" title={value} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
    {children}<Box component="span" sx={visuallyHidden}> {t('collect_opens_browser')}</Box>
  </Link>
  let shown: ReactNode = short
  if (kind.kind === 'txid' && explorer) shown = outside(`${explorer}/tx/${kind.txid}`, <Box component="span" sx={MONO}>{shortId(value)}</Box>)
  if (kind.kind === 'outpoint') {
    const owned = list.find(other => other.txid === kind.txid && other.vout === kind.vout)
    shown = owned
      ? <Link component="button" type="button" onClick={() => onBrowse(owned.outpoint)} underline="hover" title={value} sx={{ font: 'inherit', fontWeight: 600, textAlign: 'start', overflowWrap: 'anywhere' }}><bdi>{displayName(owned)}</bdi></Link>
      : explorer ? outside(`${explorer}/tx/${kind.txid}`, <Box component="span" sx={MONO}>{shortId(value)}</Box>) : short
  }
  if (kind.kind === 'pubkey') shown = name ? <Box component="span" sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}><bdi>{name}</bdi><Box component="span" title={value} sx={{ ...MONO, fontSize: 12, color: 'text.secondary', fontWeight: 400 }}>{shortId(value)}</Box></Box> : short
  if (kind.kind === 'url') {
    const url = new URL(kind.href)
    shown = outside(kind.href, <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{url.host}{url.pathname !== '/' ? shortId(url.pathname, 14, 8) : ''}</Box>)
  }
  return <Stack direction="row" alignItems="center" gap={0.5} component="span" sx={{ minWidth: 0 }}>
    <Box component="span" sx={{ minWidth: 0 }}>{shown}</Box>
    <CopyLocation value={value} label={t('collect_copy_value', { label })} />
  </Stack>
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(96px, 34%) 1fr', gap: 2, py: 1.25, alignItems: 'center', '& + &': { borderTop: theme => `1px solid ${theme.tokens.hairline}` } }}>
    <Typography component="dt" variant="body2" color="text.secondary">{term}</Typography>
    <Typography component="dd" variant="body2" sx={{ m: 0, minWidth: 0, fontWeight: 500, overflowWrap: 'anywhere' }}>{children}</Typography>
  </Box>
}


/** The picture types "Save picture" writes, and their file endings. */
const SAVE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
}

export default function CollectibleSheet({ list, outpoint, total, chain, receivedAt, busy, paused, onBrowse, onClose, onSend, onBurn, collectionHref, collectionCover, canApplyCover, onApplyCover }: {
  /** the list it browses (already filtered and sorted) */
  list: Collectible[]
  outpoint: string | null
  /** for "3 of 919": the list's length */
  total: number
  chain: Chain
  /** when this wallet got it (ms), if known */
  receivedAt?: number
  busy: boolean
  /** another sheet is on top: the arrow keys leave this one alone */
  paused: boolean
  onBrowse: (outpoint: string) => void
  onClose: () => void
  onSend: (item: Collectible) => void
  onBurn: (item: Collectible) => void
  collectionHref: (item: Collectible) => string
  /** the picture that stands for the item's collection (its cover) */
  collectionCover?: (item: Collectible) => Collectible | undefined
  /** whether it can be made its collection's cover (it has a picture and isn't already) */
  canApplyCover?: (item: Collectible) => boolean
  onApplyCover?: (item: Collectible) => void
}) {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const rtl = i18n.dir?.(i18n.language) === 'rtl'
  /** Latin names in a right-to-left page: laid out by their own direction (so a cut loses their end, not their start), aligned with the page. */
  const nameAlign = rtl ? 'right' : 'left'
  const { item, previous, next, position } = browse(list, outpoint)
  const title = item ? displayName(item) : ''
  const open = !!item
  // Send and Burn open a dialog over this sheet: the button they were opened from lets go of
  // focus first (the sheet is hidden from assistive tech while the dialog is up), and gets it
  // back when the dialog closes.
  const returnFocus = useRef<HTMLElement | null>(null)
  const openOver = (event: MouseEvent<HTMLElement>, action: () => void) => {
    returnFocus.current = event.currentTarget
    event.currentTarget.blur()
    action()
  }
  useEffect(() => {
    if (paused || !open || !returnFocus.current) return
    const el = returnFocus.current
    returnFocus.current = null
    // after the dialog's own exit (and its focus restore) has run
    const id = window.setTimeout(() => { if (el.isConnected && !(el as HTMLButtonElement).disabled) el.focus() }, 0)
    return () => window.clearTimeout(id)
  }, [paused, open])
  const [display, setDisplay] = useState<typeof DISPLAYS[number]>(() => readChoice(DISPLAY_KEY, DISPLAYS, 'flat'))
  const card3d = display === '3d'
  const toggleDisplay = () => { const next = card3d ? 'flat' : '3d'; setDisplay(next); writeChoice(DISPLAY_KEY, next) }
  const cardRef = useRef<CardHandle>(null)
  const wide = useMediaQuery((theme: any) => theme.breakpoints.up('md'))
  // Traits that describe it go in the tiles; identifiers and addresses go in Details.
  const attributes = item?.twetch && rarestFirst(item.twetch)
  const summary = item?.twetch && stats(item.twetch, i18n.language)
  const { described, references } = attributes ? { described: item.traits, references: [] } : splitTraits(item?.traits ?? [])
  const issuedAt = useIssuedAt(item ?? { txid: '', map: {} }, chain, !!item)
  const formatDate = (ms: number) => new Date(ms).toLocaleDateString(i18n.language, { dateStyle: 'medium' })
  const explorer = wocExplorerBase(chain)
  const market = item?.contract && `https://twetch.com/market/${item.contract}?token=${item.number}`
  const txUrl = (txid: string) => explorer ? `${explorer}/tx/${txid}` : ''

  useEffect(() => {
    if (!open || paused) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return
      // The arrow goes to the item on that side of the screen.
      const left = rtl ? next : previous
      const right = rtl ? previous : next
      if (event.key === 'ArrowLeft' && left) { event.preventDefault(); onBrowse(left.outpoint) }
      if (event.key === 'ArrowRight' && right) { event.preventDefault(); onBrowse(right.outpoint) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, paused, previous, next, onBrowse, rtl])

  // The browse bar: Previous and Next together in one pill at the start, Close at the end, and truly
  // centred between them (equal side columns) the collection's cover (a link to its page), the item's name and where it is
  // in the list ("3 of 919", with a thin bar showing how far along).
  const navButton = { width: 36, height: 36, borderRadius: 999 } as const
  // The side controls sit a little higher than the centre, which reads better under the grab handle
  // (nudged, so the centre's place doesn't change).
  const SIDE_LIFT = { position: 'relative', top: -6 } as const
  const header = item && <Box sx={{ display: 'grid', gridTemplateColumns: '1fr minmax(0, auto) 1fr', alignItems: 'center', columnGap: 1.5, minHeight: 52, pt: 0.5 }}>
    <Stack direction="row" sx={{ justifySelf: 'start', p: 0.25, borderRadius: 999, bgcolor: tint(0.06), ...SIDE_LIFT }}>
      <Tooltip title={t('collect_previous')}><span><IconButton onClick={() => previous && onBrowse(previous.outpoint)} disabled={!previous} aria-label={t('collect_previous')} aria-keyshortcuts={rtl ? 'ArrowRight' : 'ArrowLeft'} sx={navButton}>{rtl ? <ChevronForwardIcon /> : <ChevronBackIcon />}</IconButton></span></Tooltip>
      <Tooltip title={t('collect_next')}><span><IconButton onClick={() => next && onBrowse(next.outpoint)} disabled={!next} aria-label={t('collect_next')} aria-keyshortcuts={rtl ? 'ArrowLeft' : 'ArrowRight'} sx={navButton}>{rtl ? <ChevronBackIcon /> : <ChevronForwardIcon />}</IconButton></span></Tooltip>
    </Stack>
    <Stack direction="row" alignItems="center" gap={1.25} sx={{ minWidth: 0, maxWidth: 420 }}>
      {/* The collection's cover: a way to its page (the sheet closes on the way). */}
      <Tooltip title={item.collectionName}>
        <ButtonBase component={RouterLink} to={collectionHref(item)} onClick={onClose} aria-label={t('collect_open_collection', { name: item.collectionName })}
          sx={{ width: 36, flexShrink: 0, borderRadius: '8px', transition: 'transform 150ms ease, box-shadow 150ms ease', '&:hover': { transform: 'scale(1.06)', boxShadow: theme => `0 4px 12px -4px ${alpha(theme.palette.common.black, 0.35)}` },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 }, '@media (prefers-reduced-motion: reduce)': { '&:hover': { transform: 'none' } } }}>
          <CollectibleImage item={collectionCover?.(item) ?? item} chain={chain} eager radius={8} />
        </ButtonBase>
      </Tooltip>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="subtitle2" noWrap title={item.name} dir="auto" sx={{ lineHeight: 1.3 }}>{title}</Typography>
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ fontVariantNumeric: 'tabular-nums', lineHeight: 1.4 }}>{t('collect_position', { n: position.toLocaleString(i18n.language), total: total.toLocaleString(i18n.language) })}</Typography>
          {total > 1 && <Box aria-hidden="true" sx={{ width: 56, height: 3, borderRadius: 2, bgcolor: tint(0.1), overflow: 'hidden', flexShrink: 0 }}>
            <Box sx={{ height: '100%', width: `${Math.max(4, (position / total) * 100)}%`, bgcolor: 'text.primary', borderRadius: 2, transition: 'width 200ms ease' }} />
          </Box>}
        </Stack>
      </Box>
    </Stack>
    <IconButton onClick={onClose} disabled={busy} aria-label={t('sheet_close')} sx={{ ...navButton, justifySelf: 'end', bgcolor: tint(0.06), '&:hover': { bgcolor: tint(0.1) }, ...SIDE_LIFT }}><CloseIcon /></IconButton>
    {/* Browsing says where you are. */}
    <Box role="status" sx={visuallyHidden}>{t('collect_position_named', { name: title, n: position, total })}</Box>
  </Box>

  // The actions, docked at the bottom with the sheet scrolling under them: on wide windows pinned
  // to the foot of the details column (the picture's column runs down past them), in one column
  // across the sheet's own footer. In them: Send and Burn, half each, then More (…) with the rest: View on
  // chain, Copy location, Open collection, Show in Activity (when it's there), Apply as cover and Save picture (when
  // it has a picture). Narrow windows: across the width.
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  const closeMore = () => setMoreAnchor(null)
  const picture = usePicture(item, chain, !!item)
  const { onDownloadFile } = useContext(UserContext)
  const copyLocation = async () => {
    closeMore()
    if (!item) return
    try { await navigator.clipboard.writeText(`${item.txid}:${item.vout}`); toastCopied(true, t) } catch { toastCopied(false, t) }
  }
  const savePicture = async () => {
    closeMore()
    if (!item || picture.status !== 'ready') return
    try {
      const blob = await (await fetch(picture.url)).blob()
      // Pictures only: a file the chain calls text/html (or anything else) is never saved as one.
      const extension = SAVE_EXTENSIONS[blob.type.split(';')[0].trim().toLowerCase()]
      if (!extension) { toast.error(t('collect_save_failed')); return }
      const base = displayName(item).replace(/[\\/:*?"<>|#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'collectible'
      const saved = await onDownloadFile(blob, `${base}.${extension}`)
      if (saved === false) toast.error(t('collect_save_failed'))
    } catch { toast.error(t('collect_save_failed')) }
  }
  const actions = item ? <Box sx={{ width: '100%' }}>
    <Stack direction="row" gap={1} sx={{ minWidth: 0 }}>
      {item.unlock && <>
        <Button size="large" variant="contained" startIcon={<PaperPlaneOutlineIcon />} onClick={event => openOver(event, () => onSend(item))} disabled={busy}
          sx={{ ...ICON_GAP, flex: 1, borderRadius: 999, fontWeight: 600 }}>{t('collect_send')}</Button>
        <Button size="large" startIcon={<FlameOutlineIcon />} onClick={event => openOver(event, () => onBurn(item))} disabled={busy}
          sx={{ ...TONAL, flex: 1, color: theme => theme.tokens.error }}>{t('collect_burn')}</Button>
      </>}
      <Tooltip title={t('collect_more_actions')}>
        <IconButton onClick={event => setMoreAnchor(event.currentTarget)} aria-label={t('collect_more_actions')} aria-haspopup="menu" aria-expanded={!!moreAnchor} disabled={busy}
          sx={{ width: 52, height: 52, flexShrink: 0, borderRadius: 999, bgcolor: tint(0.07), '&:hover': { bgcolor: tint(0.12) } }}><EllipsisHorizontalIcon /></IconButton>
      </Tooltip>
    </Stack>
    <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={closeMore} anchorOrigin={{ vertical: 'top', horizontal: 'right' }} transformOrigin={{ vertical: 'bottom', horizontal: 'right' }} slotProps={{ paper: { sx: { mt: -1 } } }}>
      {explorer && <MenuItem component="a" href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" onClick={closeMore}>
        <ListItemIcon><OpenOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_view_on_chain')}<Box component="span" sx={visuallyHidden}> {t('collect_opens_browser')}</Box>
      </MenuItem>}
      <MenuItem onClick={() => void copyLocation()}><ListItemIcon><CopyOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_copy_location')}</MenuItem>
      <MenuItem component={RouterLink} to={collectionHref(item)} onClick={() => { closeMore(); onClose() }}><ListItemIcon><LayersOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_menu_open_collection')}</MenuItem>
      {receivedAt && <MenuItem component={RouterLink} to={`/dashboard/activity?txid=${item.txid}`} onClick={() => { closeMore(); onClose() }}><ListItemIcon><TimeOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_show_in_activity')}</MenuItem>}
      {onApplyCover && canApplyCover?.(item) && <MenuItem onClick={() => { closeMore(); onApplyCover(item) }}><ListItemIcon><ImageOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_apply_cover')}</MenuItem>}
      {picture.status === 'ready' && <MenuItem onClick={() => void savePicture()}><ListItemIcon><DownloadOutlineIcon fontSize="small" /></ListItemIcon>{t('collect_save_picture')}</MenuItem>}
    </Menu>
  </Box> : undefined

  return <BottomSheet open={open} onClose={onClose} labelledBy={titleId} header={header} width="lg" busy={busy} actions={wide ? undefined : actions} fadeBottom={!wide}>
    {item && <Box sx={{
      display: 'grid', alignItems: 'start', columnGap: 4, rowGap: 3, pb: wide ? 0 : 1,
      gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 5fr) minmax(0, 6fr)' },
      gridTemplateAreas: { xs: '"head" "picture" "rest"', md: '"picture head" "picture rest"' },
      gridTemplateRows: { md: 'auto 1fr' },
    }}>
      {/* Narrow windows: a picture no taller than half the window, so the name and Send stay in view. */}
      <Box sx={{ gridArea: 'picture', width: { xs: 'min(100%, 45vh)', md: '100%' }, justifySelf: 'center', minWidth: 0 }}>
        {card3d
          ? <CollectibleCard3D ref={cardRef} item={item} chain={chain} receivedAt={receivedAt} />
          : <CollectibleImage item={item} chain={chain} eager radius={16} alt={title} />}
        {/* Flat picture or 3D card (remembered); while it's a card, Flip turns it over. */}
        <Stack direction="row" alignItems="center" justifyContent="center" flexWrap="wrap" gap={1} sx={{ mt: 1.5 }}>
          <Button size="small" onClick={toggleDisplay} aria-pressed={card3d} startIcon={<CubeOutlineIcon />}
            sx={{ ...TONAL, ...(card3d && { bgcolor: 'text.primary', color: 'background.paper', '&:hover': { bgcolor: 'text.primary', opacity: 0.88 } }) }}>{t('collect_view_3d')}</Button>
          {card3d && <Button size="small" onClick={() => cardRef.current?.flip()} startIcon={<SyncOutlineIcon />} sx={TONAL}>{t('collect_card_flip')}</Button>}
          {card3d && <Typography variant="caption" color="text.secondary" sx={{ width: '100%', textAlign: 'center' }}>{t('collect_card_hint')}</Typography>}
        </Stack>
      </Box>

      {/* The name leads: the collection small above it, the number as a pill beside it, and when it
          was issued under it. */}
      <Box sx={{ gridArea: 'head', minWidth: 0 }}>
        <Link component={RouterLink} to={collectionHref(item)} onClick={onClose} underline="hover" dir="auto"
          sx={{ typography: 'caption', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary' }}>{item.collectionName}</Link>
        <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.25} rowGap={0.5} sx={{ mt: 0.75 }}>
          <Typography id={titleId} variant="h3" component="h2" dir="auto" sx={{ minWidth: 0, overflowWrap: 'anywhere', textWrap: 'balance', textAlign: nameAlign }}>{title}</Typography>
          {item.number !== undefined && <Box component="span" sx={{ flexShrink: 0, typography: 'subtitle2', fontWeight: 600, fontVariantNumeric: 'tabular-nums', px: 1.25, py: 0.25, borderRadius: 999, bgcolor: tint(0.07) }}>#{item.number.toLocaleString(i18n.language)}</Box>}
        </Stack>
        {issuedAt && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {t('collect_issued_on', { date: formatDate(issuedAt) })}
        </Typography>}

        {/* Send and Burn are in the row docked at the bottom; one that can't move says why here. */}
        {!item.unlock && <Alert severity="info" sx={{ mt: 2.5 }}>{t('collect_cant_move')}</Alert>}
      </Box>

      <Box sx={{ gridArea: 'rest', minWidth: 0, alignSelf: 'stretch', display: 'flex', flexDirection: 'column' }}>
        {/* Traits first (what makes this one itself), then the details (collapsed until asked for),
            then its story so far. Each section opens and closes from its heading, and stays as you left it. */}
        {!!summary?.length && <Section id="statistics" title={t('collect_statistics')}>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(104px, 1fr))', gap: 1.5, m: 0, py: 1 }}>
            {summary.map(([key, value]) => <Box key={key}>
              <Typography component="dt" variant="caption" color="text.secondary">{t(key)}</Typography>
              <Typography component="dd" dir="auto" sx={{ m: 0, fontWeight: 600, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>)}
          </Box>
        </Section>}
        {described.length > 0 && <Section id="traits" title={t('collect_traits')}>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gridAutoRows: '1fr', alignItems: 'stretch', gap: 1 }}>
            {described.map(([key, value], index) => <Box component="li" key={index} sx={{ display: 'flex', flexDirection: 'column', p: 1.5, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary" component="p" noWrap title={key}>{traitLabel(key)}</Typography>
              <Typography component="p" dir="auto" sx={{ ...TRAIT_VALUE_SX[traitSize(value)], overflowWrap: 'anywhere' }}>{value}</Typography>
              {attributes && <Stack gap={0.75} sx={{ mt: 'auto', pt: 1.25, alignItems: 'flex-start' }}>
                {attributes[index].rarity && <Typography variant="caption" sx={{ bgcolor: tint(0.08), borderRadius: 2, px: 1, py: 0.25, fontWeight: 600, maxWidth: '100%', overflowWrap: 'anywhere' }}>
                  {attributes[index].rarity}
                </Typography>}
                {attributes[index].count && <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  <bdi>{[attributes[index].count.toLocaleString(i18n.language), frequency(attributes[index].count, item.twetch?.series, i18n.language)].filter(Boolean).join(' · ')}</bdi>
                </Typography>}
              </Stack>}
            </Box>)}
          </Box>
        </Section>}

        <Section id="details" title={t('collect_details')} defaultOpen={false}>
        <Box component="dl" sx={{ m: 0 }}>
          <Row term={t('collect_collection')}><bdi>{item.collectionName}</bdi></Row>
          {market && <Row term={t('collect_twetch_link')}>
            <RefValue value={market} kind={{ kind: 'url', href: market }} label={t('collect_twetch_link')} explorer={explorer} list={list} onBrowse={onBrowse} />
          </Row>}
          <Row term={t('collect_location')}>
            <Stack direction="row" alignItems="center" gap={0.5} component="span" dir="ltr" sx={{ justifyContent: rtl ? 'flex-end' : 'flex-start' }}>
              {explorer
                ? <Link href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" underline="hover" title={`${item.txid}:${item.vout}`} sx={{ fontVariantNumeric: 'tabular-nums', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Link>
                : <Box component="span" title={`${item.txid}:${item.vout}`} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Box>}
              <CopyLocation value={`${item.txid}:${item.vout}`} label={t('collect_copy_location')} />
            </Stack>
          </Row>
          {references.map(([key, value, kind]) => <Row key={key} term={traitLabel(key)}>
            <RefValue value={value} kind={kind} label={traitLabel(key)} explorer={explorer} list={list} onBrowse={onBrowse} />
          </Row>)}
        </Box>
        </Section>

        {/* Newest first, on a thin line: into this wallet, then issued. (The transaction it came
            in is "View on chain" in the bottom row: no second link to it here.) */}
        <Section id="history" title={t('collect_history')}>
        <Box component="ol" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {[
            // Received is an entry in your Activity (that's where its date comes from): it opens there.
            { key: 'received', label: t('collect_history_received'), at: receivedAt, to: receivedAt ? `/dashboard/activity?txid=${item.txid}` : undefined },
            ...(issuedAt ? [{ key: 'issued', label: t('collect_issued'), at: issuedAt, to: undefined as string | undefined }] : [])
          ].map((event, index, events) => <Box component="li" key={event.key} sx={{ position: 'relative', display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, py: 1, paddingInlineStart: 3,
            '&::before': { content: '""', position: 'absolute', insetInlineStart: 4, top: 15, width: 9, height: 9, borderRadius: '50%', bgcolor: index === 0 ? 'text.primary' : 'background.paper', border: '2px solid', borderColor: 'text.primary', boxSizing: 'border-box' },
            ...(index < events.length - 1 && { '&::after': { content: '""', position: 'absolute', insetInlineStart: 8, top: 26, bottom: -14, width: '1px', bgcolor: theme => theme.tokens.separator } }) }}>
            {event.to
              ? <Link component={RouterLink} to={event.to} onClick={onClose} underline="hover" variant="body2" aria-label={t('collect_history_open_activity', { event: event.label })}
                  sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 500, color: 'text.primary' }}>
                  {event.label}<ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 15, color: 'text.secondary', ...(rtl && { transform: 'scaleX(-1)' }) }} />
                </Link>
              : <Typography variant="body2" sx={{ fontWeight: 500 }}>{event.label}</Typography>}
            {event.at && <Typography variant="body2" color="text.secondary" component="time" dateTime={new Date(event.at).toISOString()}>{formatDate(event.at)}</Typography>}
          </Box>)}
        </Box>
        </Section>

        {/* Wide windows: the actions, pinned to the foot of this column as it scrolls, over a fade. */}
        {wide && actions && <Box sx={{ position: 'sticky', bottom: 0, zIndex: 1, mt: 'auto', pt: 4, pb: 3, mb: -3,
          // the sheet's own colour at its foot (it shades from sheetTop to sheetBase)
          background: theme => `linear-gradient(to bottom, ${alpha(theme.tokens.sheetBase, 0)} 0, ${theme.tokens.sheetBase} 28px)` }}>
          {actions}
        </Box>}
      </Box>
    </Box>}
  </BottomSheet>
}
