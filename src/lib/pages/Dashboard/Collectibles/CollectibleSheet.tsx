/**
 * One collectible, in a bottom sheet that scrolls: a browse bar (Previous, its name and "3 of
 * 919", Next, Close) stays at the top; below, the picture and beside it the collection, the name,
 * Send and Burn, the details, its traits, its history in this wallet and a link to the explorer.
 * On narrow windows the name and Send / Burn come first, then a picture no taller than half the
 * window, then the rest.
 *
 * ← and → browse the list it was opened from (the filtered, sorted one), by where things are on
 * screen: in a right-to-left language Previous is on the right, so → goes back. Esc closes.
 */
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { CheckmarkIcon, ChevronBackIcon, ChevronForwardIcon, CloseIcon, CopyOutlineIcon, FlameOutlineIcon, OpenOutlineIcon, PaperPlaneOutlineIcon } from '../../../components/icons'
import { toastCopied } from '../../../utils/toast'
import { isTypingTarget } from '../../../components/shell/shortcuts'
import { wocExplorerBase, type Chain } from '../../../utils/woc'
import CollectibleImage from './CollectibleImage'
import { browse, displayName, shortLocation, type Collectible } from './collectiblesModel'

const tint = (amount: number) => (theme: any) => alpha(theme.palette.text.primary, amount)
/** Icon and label spaced with a gap, so the space is right in both reading directions (MUI's startIcon margins are physical). */
const ICON_GAP = { gap: 1, '& .MuiButton-startIcon': { m: 0 } } as const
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

function Row({ term, children }: { term: string; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(96px, 34%) 1fr', gap: 2, py: 1.25, alignItems: 'center', '& + &': { borderTop: theme => `1px solid ${theme.tokens.hairline}` } }}>
    <Typography component="dt" variant="body2" color="text.secondary">{term}</Typography>
    <Typography component="dd" variant="body2" sx={{ m: 0, minWidth: 0, fontWeight: 500, overflowWrap: 'anywhere' }}>{children}</Typography>
  </Box>
}

export default function CollectibleSheet({ list, outpoint, total, chain, receivedAt, busy, paused, onBrowse, onClose, onSend, onBurn, collectionHref }: {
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
  const explorer = wocExplorerBase(chain)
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

  const header = item && <Stack direction="row" alignItems="center" gap={0.5} sx={{ minHeight: 48, pt: 0.5 }}>
    <Tooltip title={t('collect_previous')}><span><IconButton onClick={() => previous && onBrowse(previous.outpoint)} disabled={!previous} aria-label={t('collect_previous')} aria-keyshortcuts={rtl ? 'ArrowRight' : 'ArrowLeft'}>{rtl ? <ChevronForwardIcon /> : <ChevronBackIcon />}</IconButton></span></Tooltip>
    <Box sx={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
      <Typography variant="subtitle2" noWrap title={item.name} dir="auto" sx={{ textAlign: 'center' }}>{title}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('collect_position', { n: position.toLocaleString(i18n.language), total: total.toLocaleString(i18n.language) })}</Typography>
    </Box>
    <Tooltip title={t('collect_next')}><span><IconButton onClick={() => next && onBrowse(next.outpoint)} disabled={!next} aria-label={t('collect_next')} aria-keyshortcuts={rtl ? 'ArrowLeft' : 'ArrowRight'}>{rtl ? <ChevronBackIcon /> : <ChevronForwardIcon />}</IconButton></span></Tooltip>
    <IconButton onClick={onClose} disabled={busy} aria-label={t('sheet_close')}><CloseIcon /></IconButton>
    {/* Browsing says where you are. */}
    <Box role="status" sx={visuallyHidden}>{t('collect_position_named', { name: title, n: position, total })}</Box>
  </Stack>

  return <BottomSheet open={open} onClose={onClose} labelledBy={titleId} header={header} width="lg" busy={busy}>
    {item && <Box sx={{
      display: 'grid', alignItems: 'start', columnGap: 4, rowGap: 3, pb: 1,
      gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 5fr) minmax(0, 6fr)' },
      gridTemplateAreas: { xs: '"head" "picture" "rest"', md: '"picture head" "picture rest"' },
      gridTemplateRows: { md: 'auto 1fr' },
    }}>
      {/* Narrow windows: a picture no taller than half the window, so the name and Send stay in view. */}
      <Box sx={{ gridArea: 'picture', width: { xs: 'min(100%, 45vh)', md: '100%' }, justifySelf: 'center', minWidth: 0 }}>
        <CollectibleImage item={item} chain={chain} eager radius={16} alt={title} />
      </Box>

      <Box sx={{ gridArea: 'head', minWidth: 0 }}>
        <Link component={RouterLink} to={collectionHref(item)} onClick={onClose} variant="body2" underline="hover" dir="auto" sx={{ color: 'text.secondary', fontWeight: 500 }}>{item.collectionName}</Link>
        <Stack direction="row" alignItems="baseline" gap={1.5} sx={{ mt: 0.5 }}>
          <Typography id={titleId} variant="h3" component="h2" dir="auto" sx={{ minWidth: 0, overflowWrap: 'anywhere', textWrap: 'balance', textAlign: nameAlign }}>{title}</Typography>
          {item.number !== undefined && <Typography component="span" variant="h5" color="text.secondary" sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>#{item.number.toLocaleString(i18n.language)}</Typography>}
        </Stack>

        {item.unlock
          ? <Stack direction="row" gap={1} sx={{ mt: 2.5 }}>
              <Button variant="contained" startIcon={<PaperPlaneOutlineIcon />} onClick={event => openOver(event, () => onSend(item))} disabled={busy} sx={{ ...ICON_GAP, borderRadius: 999, px: 2.5, fontWeight: 600 }}>{t('collect_send')}</Button>
              <Button startIcon={<FlameOutlineIcon />} onClick={event => openOver(event, () => onBurn(item))} disabled={busy} sx={{ ...TONAL, color: theme => theme.tokens.error }}>{t('collect_burn')}</Button>
            </Stack>
          : <Alert severity="info" sx={{ mt: 2.5 }}>{t('collect_cant_move')}</Alert>}
      </Box>

      <Box sx={{ gridArea: 'rest', minWidth: 0 }}>
        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mb: 0.5 }}>{t('collect_details')}</Typography>
        <Box component="dl" sx={{ m: 0 }}>
          <Row term={t('collect_collection')}><bdi>{item.collectionName}</bdi></Row>
          <Row term={t('collect_location')}>
            <Stack direction="row" alignItems="center" gap={0.5} component="span" dir="ltr" sx={{ justifyContent: rtl ? 'flex-end' : 'flex-start' }}>
              {explorer
                ? <Link href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" underline="hover" title={`${item.txid}:${item.vout}`} sx={{ fontVariantNumeric: 'tabular-nums', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Link>
                : <Box component="span" title={`${item.txid}:${item.vout}`} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Box>}
              <CopyLocation value={`${item.txid}:${item.vout}`} label={t('collect_copy_location')} />
            </Stack>
          </Row>
        </Box>

        {item.traits.length > 0 && <>
          <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 3.5, mb: 1.25 }}>{t('collect_traits')}</Typography>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', alignItems: 'start', gap: 1 }}>
            {item.traits.map(([key, value]) => <Box component="li" key={key} sx={{ p: 1.5, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary" component="p" noWrap title={key}>{key}</Typography>
              <Typography variant="body2" component="p" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>)}
          </Box>
        </>}

        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 3.5, mb: 0.5 }}>{t('collect_history')}</Typography>
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          <Box component="li" sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, py: 1.25 }}>
            {/* The transaction it came in is "View on chain" below: no second link to it here. */}
            <Typography variant="body2" sx={{ fontWeight: 500 }}>{t('collect_history_received')}</Typography>
            {receivedAt && <Typography variant="body2" color="text.secondary" component="time" dateTime={new Date(receivedAt).toISOString()}>{new Date(receivedAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}</Typography>}
          </Box>
        </Box>

        {explorer && <Button component="a" href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" startIcon={<OpenOutlineIcon />} sx={{ ...TONAL, mt: 3 }}>
          {t('collect_view_on_chain')}<Box component="span" sx={visuallyHidden}> {t('collect_opens_browser')}</Box>
        </Button>}
      </Box>
    </Box>}
  </BottomSheet>
}
