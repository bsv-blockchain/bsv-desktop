/**
 * One collectible, in a bottom sheet that scrolls: a browse bar (Previous, its name and "3 of
 * 919", Next, Close) stays at the top; below, the picture with its traits as chips, and beside it
 * (under it on narrow windows) the collection, the name, Send and Burn, the details, every trait,
 * its history in this wallet and a link to the explorer.
 *
 * ← and → browse the list it was opened from (the filtered, sorted one); Esc closes.
 */
import { useEffect, useId, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import CopyButton from '../../../components/CopyButton'
import { ChevronBackIcon, ChevronForwardIcon, CloseIcon, FlameOutlineIcon, OpenOutlineIcon, PaperPlaneOutlineIcon } from '../../../components/icons'
import { isTypingTarget } from '../../../components/shell/shortcuts'
import { wocExplorerBase, type Chain } from '../../../utils/woc'
import CollectibleImage from './CollectibleImage'
import { browse, shortLocation, type Collectible } from './collectiblesModel'

const tint = (amount: number) => (theme: any) => alpha(theme.palette.text.primary, amount)
const TONAL = { borderRadius: 999, px: 2, fontWeight: 600, color: 'text.primary', bgcolor: tint(0.07), '&:hover': { bgcolor: tint(0.12) } } as const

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
  const { item, previous, next, position } = browse(list, outpoint)
  const open = !!item
  const explorer = wocExplorerBase(chain)
  const txUrl = (txid: string) => explorer ? `${explorer}/tx/${txid}` : ''

  useEffect(() => {
    if (!open || paused) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return
      if (event.key === 'ArrowLeft' && previous) { event.preventDefault(); onBrowse(previous.outpoint) }
      if (event.key === 'ArrowRight' && next) { event.preventDefault(); onBrowse(next.outpoint) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, paused, previous, next, onBrowse])

  const header = item && <Stack direction="row" alignItems="center" gap={0.5} sx={{ minHeight: 48, pt: 0.5 }}>
    <Tooltip title={t('collect_previous')}><span><IconButton onClick={() => previous && onBrowse(previous.outpoint)} disabled={!previous} aria-label={t('collect_previous')} aria-keyshortcuts="ArrowLeft"><ChevronBackIcon /></IconButton></span></Tooltip>
    <Box sx={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
      <Typography variant="subtitle2" noWrap title={item.name}>{item.name}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('collect_position', { n: position.toLocaleString(i18n.language), total: total.toLocaleString(i18n.language) })}</Typography>
    </Box>
    <Tooltip title={t('collect_next')}><span><IconButton onClick={() => next && onBrowse(next.outpoint)} disabled={!next} aria-label={t('collect_next')} aria-keyshortcuts="ArrowRight"><ChevronForwardIcon /></IconButton></span></Tooltip>
    <IconButton onClick={onClose} disabled={busy} aria-label={t('sheet_close')}><CloseIcon /></IconButton>
    {/* Browsing says where you are. */}
    <Box role="status" sx={visuallyHidden}>{t('collect_position_named', { name: item.name, n: position, total })}</Box>
  </Stack>

  const chips = item?.traits.slice(0, 6) ?? []
  return <BottomSheet open={open} onClose={onClose} labelledBy={titleId} header={header} width="lg" busy={busy}>
    {item && <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 5fr) minmax(0, 6fr)' }, gap: { xs: 3, md: 4 }, alignItems: 'start', pb: 1 }}>
      <Box>
        <CollectibleImage item={item} chain={chain} eager radius={16} alt={item.name} />
        {chips.length > 0 && <Stack component="ul" direction="row" flexWrap="wrap" gap={1} aria-label={t('collect_traits')} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1.5 }}>
          {chips.map(([key, value]) => <Box component="li" key={key} sx={{ typography: 'caption', px: 1.25, py: 0.5, borderRadius: 999, bgcolor: tint(0.06), color: 'text.secondary', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {key}: <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>{value}</Box>
          </Box>)}
        </Stack>}
      </Box>

      <Box sx={{ minWidth: 0 }}>
        <Link component={RouterLink} to={collectionHref(item)} onClick={onClose} variant="body2" underline="hover" sx={{ color: 'text.secondary', fontWeight: 500 }}>{item.collectionName}</Link>
        <Typography id={titleId} variant="h3" component="h2" sx={{ mt: 0.5, overflowWrap: 'anywhere', textWrap: 'balance' }}>{item.name}</Typography>

        {item.unlock
          ? <Stack direction="row" gap={1} sx={{ mt: 2.5 }}>
              <Button variant="contained" startIcon={<PaperPlaneOutlineIcon />} onClick={() => onSend(item)} disabled={busy} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>{t('collect_send')}</Button>
              <Button startIcon={<FlameOutlineIcon />} onClick={() => onBurn(item)} disabled={busy} sx={{ ...TONAL, color: theme => theme.tokens.error }}>{t('collect_burn')}</Button>
            </Stack>
          : <Alert severity="info" sx={{ mt: 2.5 }}>{t('collect_cant_move')}</Alert>}

        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 3.5, mb: 0.5 }}>{t('collect_details')}</Typography>
        <Box component="dl" sx={{ m: 0 }}>
          <Row term={t('collect_collection')}>{item.collectionName}</Row>
          {item.number !== undefined && <Row term={t('collect_number')}>#{item.number}</Row>}
          <Row term={t('collect_location')}>
            <Stack direction="row" alignItems="center" gap={0.5} component="span">
              {explorer
                ? <Link href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" underline="hover" title={`${item.txid}:${item.vout}`} sx={{ fontVariantNumeric: 'tabular-nums', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Link>
                : <Box component="span" title={`${item.txid}:${item.vout}`} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{shortLocation(item)}</Box>}
              <CopyButton value={`${item.txid}:${item.vout}`} label={t('collect_copy_location')} />
            </Stack>
          </Row>
          <Row term={t('collect_basket')}>{item.basket}</Row>
        </Box>

        {item.traits.length > 0 && <>
          <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 3.5, mb: 1.25 }}>{t('collect_traits')}</Typography>
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 1 }}>
            {item.traits.map(([key, value]) => <Box component="li" key={key} sx={{ p: 1.5, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary, minWidth: 0 }}>
              <Typography variant="caption" color="text.secondary" component="p" noWrap title={key}>{key}</Typography>
              <Typography variant="body2" component="p" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</Typography>
            </Box>)}
          </Box>
        </>}

        <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600, mt: 3.5, mb: 0.5 }}>{t('collect_history')}</Typography>
        <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          <Box component="li" sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, py: 1.25 }}>
            <Typography variant="body2" sx={{ fontWeight: 500 }}>{t('collect_history_received')}</Typography>
            <Stack direction="row" alignItems="baseline" gap={1.5}>
              {receivedAt && <Typography variant="body2" color="text.secondary" component="time" dateTime={new Date(receivedAt).toISOString()}>{new Date(receivedAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}</Typography>}
              {explorer && <Link href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" variant="body2" underline="hover">{t('collect_history_view')}<Box component="span" sx={visuallyHidden}> {t('collect_opens_browser')}</Box></Link>}
            </Stack>
          </Box>
        </Box>

        {explorer && <Button component="a" href={txUrl(item.txid)} target="_blank" rel="noopener noreferrer" startIcon={<OpenOutlineIcon />} sx={{ ...TONAL, mt: 3 }}>
          {t('collect_view_on_chain')}<Box component="span" sx={visuallyHidden}> {t('collect_opens_browser')}</Box>
        </Button>}
      </Box>
    </Box>}
  </BottomSheet>
}
