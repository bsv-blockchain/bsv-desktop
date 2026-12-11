/**
 * Home's Collectibles tab: the newest few collectibles as a list (picture, name, collection and
 * number, and at the end when it arrived: "2 days ago" over the date); a row opens the item on
 * the Collectibles page. Arrival times are read from the wallet's actions, as the Collectibles
 * page does; until then (or for one with none) the wallet's own order stands. Loading: placeholder rows; none yet:
 * the Collectibles page's empty picture and words.
 */
import { useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import type { WalletInterface } from '@bsv/sdk'
import { Box, ButtonBase, Paper, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { CollectiblesArt } from '../../../components/art/CollectiblesArt'
import { SkeletonBlock } from '../../../components/Skeleton'
import { ChevronForwardIcon } from '../../../components/icons'
import type { Chain } from '../../../utils/woc'
import CollectibleImage from '../Collectibles/CollectibleImage'
import { displayName, type Collectible } from '../Collectibles/collectiblesModel'
import { readActionTimes } from '../activity/readActionTimes'
import { relativeTime } from '../Apps/appsModel'

export const HOME_COLLECTIBLES = 6

/** The newest first: by when each arrived where known, else the wallet's order reversed (it lists oldest first). */
export function homeCollectibles(items: Collectible[], limit = HOME_COLLECTIBLES, times: ReadonlyMap<string, number> = new Map()): Collectible[] {
  const order = new Map(items.map((item, index) => [item.outpoint, index]))
  return [...items].sort((a, b) => (times.get(b.txid) ?? 0) - (times.get(a.txid) ?? 0) || order.get(b.outpoint)! - order.get(a.outpoint)!).slice(0, limit)
}

/** Names can be in any script (dir="auto"); either way they line up with the page's own side. */
const START_SX = { textAlign: 'left', '[dir="rtl"] &': { textAlign: 'right' } } as const

export default function HomeCollectiblesCard({ items, loading, chain, wallet, originator }: {
  items: Collectible[]; loading: boolean; chain: Chain
  /** to read when each arrived */
  wallet?: Pick<WalletInterface, 'listActions'>; originator: string
}) {
  const { t, i18n } = useTranslation()
  const [times, setTimes] = useState<ReadonlyMap<string, number>>(new Map())
  useEffect(() => {
    if (!wallet || loading || !items.length) return
    let alive = true
    readActionTimes(wallet, originator, 2000).then(map => { if (alive) setTimes(map) }, () => { /* the wallet's order stands */ })
    return () => { alive = false }
  }, [wallet, originator, loading, items])
  const shown = homeCollectibles(items, HOME_COLLECTIBLES, times)
  const now = Date.now()
  const numbers = new Intl.NumberFormat(i18n.language)
  const row = { position: 'relative', '& + &::before': { content: '""', position: 'absolute', top: 0, insetInlineStart: 72, insetInlineEnd: 0, height: '1px', bgcolor: 'divider' } } as const
  return <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
    {loading && !shown.length
      ? <Box aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <Stack key={index} direction="row" alignItems="center" gap={1.5} sx={{ px: 2.5, py: 1.5, ...row }}>
          <SkeletonBlock width={40} height={40} radius={8} />
          <Stack gap={0.75} sx={{ flex: 1 }}><SkeletonBlock width={['48%', '62%', '40%', '55%'][index]} height={12} /><SkeletonBlock width={90} height={10} /></Stack>
        </Stack>)}</Box>
      : shown.length
        ? <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>{shown.map(item => {
            const name = displayName(item)
            return <Box component="li" key={item.outpoint} sx={row}>
              <ButtonBase component={RouterLink} to={`/dashboard/collectibles/${item.collectionId}?item=${encodeURIComponent(item.outpoint)}`}
                sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.5, px: 2.5, py: 1.5, textAlign: 'start', transition: 'background-color 120ms',
                  '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
                <Box sx={{ width: 40, flexShrink: 0 }}><CollectibleImage item={item} chain={chain} radius={8} /></Box>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography variant="subtitle2" noWrap dir="auto" title={item.name} sx={START_SX}>{name}</Typography>
                  <Typography variant="caption" color="text.secondary" noWrap dir="auto" sx={{ ...START_SX, display: 'block', fontVariantNumeric: 'tabular-nums' }}>
                    {item.collectionName}{item.number !== undefined ? ` · #${numbers.format(item.number)}` : ''}
                  </Typography>
                </Box>
                {/* when it arrived: how long ago, over the date */}
                {times.has(item.txid) && <Box component="time" dateTime={new Date(times.get(item.txid)!).toISOString()} sx={{ flexShrink: 0, textAlign: 'end' }}>
                  <Typography variant="body2" component="span" noWrap sx={{ display: 'block', fontWeight: 500, lineHeight: 1.43 }}>{relativeTime(times.get(item.txid), now, i18n.language)}</Typography>
                  <Typography variant="caption" component="span" color="text.secondary" noWrap sx={{ display: 'block', fontVariantNumeric: 'tabular-nums' }}>
                    {new Date(times.get(item.txid)!).toLocaleDateString(i18n.language, { dateStyle: 'medium' })}
                  </Typography>
                </Box>}
                <ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 16, color: 'text.secondary', '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />
              </ButtonBase>
            </Box>
          })}</Box>
        : <EmptyState compact art={<CollectiblesArt scale={0.8} />} title={t('collect_empty_title')} body={t('collect_empty_body')} />}
  </Paper>
}
