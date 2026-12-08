/**
 * Choosing a collection's cover: its items in a grid (the ones with a picture), the current cover
 * marked. Choosing one applies it and closes; "Use the usual cover" goes back to the first item
 * that has a picture.
 */
import { Box, Button, ButtonBase, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { CheckmarkIcon } from '../../../components/icons'
import type { Chain } from '../../../utils/woc'
import CollectibleImage from './CollectibleImage'
import { displayName, type Collection } from './collectiblesModel'

export default function CoverPicker({ collection, chain, custom, onPick, onReset, onClose }: {
  collection: Collection | null
  chain: Chain
  /** a cover was chosen (so going back to the usual one is offered) */
  custom: boolean
  onPick: (outpoint: string) => void
  onReset: () => void
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const items = (collection?.items ?? []).filter(item => item.picture.kind === 'inline' || item.picture.kind === 'b')
  return <BottomSheet open={!!collection} onClose={onClose} title={t('collect_cover_title')} description={collection ? t('collect_cover_body', { name: collection.name }) : undefined} width="md"
    actions={custom ? <Button onClick={onReset} sx={{ borderRadius: 999 }}>{t('collect_reset_cover')}</Button> : undefined}>
    <Box component="ul" aria-label={t('collect_cover_title')} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 1.5 }}>
      {items.map(item => {
        const current = collection?.cover?.outpoint === item.outpoint
        const name = displayName(item)
        return <Box component="li" key={item.outpoint} sx={{ minWidth: 0 }}>
          <ButtonBase onClick={() => onPick(item.outpoint)} aria-pressed={current} aria-label={name}
            sx={{ display: 'block', width: '100%', textAlign: 'start', borderRadius: 3, p: 0.75, position: 'relative',
              outline: current ? '2px solid' : 'none', outlineColor: 'text.primary', outlineOffset: -2,
              '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
            <CollectibleImage item={item} chain={chain} radius={10} />
            <Typography variant="caption" component="span" noWrap dir="auto" sx={{ display: 'block', mt: 0.75, px: 0.25, fontWeight: current ? 600 : 500 }}>
              {name}{item.number !== undefined && name.indexOf(`#${item.number}`) < 0 ? ` · #${item.number.toLocaleString(i18n.language)}` : ''}
            </Typography>
            {current && <Box aria-hidden="true" sx={{ position: 'absolute', top: 12, insetInlineEnd: 12, width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'text.primary', color: 'background.paper', boxShadow: '0 2px 8px rgba(0,0,0,0.3)' }}>
              <CheckmarkIcon sx={{ fontSize: 14 }} />
            </Box>}
          </ButtonBase>
        </Box>
      })}
    </Box>
  </BottomSheet>
}
