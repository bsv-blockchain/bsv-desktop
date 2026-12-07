import React from 'react'
import { Box, ButtonBase, IconButton, Typography } from '@mui/material'
import SigilFace from '../../../components/sigil/SigilFace'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { CloseIcon } from '../../../components/icons'
import { ROVING_LIST_SX, useRovingList } from '../useRovingList'
import type { RecentRecipient } from './recentRecipients'

const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-4)}`
export const recentLabel = (row: RecentRecipient) => row.name || short(row.recipient)

/**
 * "Pay again": the people paid most recently from this device, one click to fill in Send.
 * One Tab stop; Left and Right move between people (useRovingList), Enter picks, Delete forgets
 * (the × does the same for the pointer). The list is only on this device, and says so.
 */
export default function PayAgain({ recents, selected, onPick, onForget }: {
  recents: RecentRecipient[]
  /** the recipient currently in the Send form, shown as chosen */
  selected?: string
  onPick: (row: RecentRecipient) => void
  onForget: (row: RecentRecipient) => void
}) {
  const { t } = useTranslation()
  const roving = useRovingList(recents.length, { grid: true })
  // Forgetting from the keyboard keeps focus in the list, on the person who moved into that place.
  const forget = (row: RecentRecipient, index: number) => { onForget(row); if (recents.length > 1) requestAnimationFrame(() => roving.focusIndex(Math.min(index, recents.length - 2))) }
  if (!recents.length) return null
  return <Box component="section" aria-labelledby="payments-recents-title">
    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, mb: 1.25 }}>
      <Typography id="payments-recents-title" variant="subtitle2" component="h3">{t('payments_v2_recent_title')}</Typography>
      <Typography variant="caption" color="text.secondary">{t('payments_v2_recent_private')}</Typography>
    </Box>
    <Box role="list" {...roving.containerProps} sx={[{ display: 'flex', gap: 1, overflowX: 'auto', pb: 0.5, mx: -0.5, px: 0.5, scrollbarWidth: 'thin' }, ROVING_LIST_SX]}>
      {recents.map((row, index) => {
        const label = recentLabel(row)
        const chosen = !!selected && selected.toLowerCase() === row.recipient.toLowerCase()
        return <Box role="listitem" key={row.recipient} sx={{ position: 'relative', flexShrink: 0, '&:hover .forget, &:focus-within .forget': { opacity: 1 } }}>
          <ButtonBase
            {...roving.itemProps(index)}
            aria-pressed={chosen}
            aria-keyshortcuts="Delete"
            title={row.recipient}
            onClick={() => onPick(row)}
            onKeyDown={event => { if ((event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); forget(row, index) } }}
            sx={theme => ({
              width: 104, px: 1, pt: 1.5, pb: 1.25, borderRadius: 3, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75,
              bgcolor: chosen ? alpha(theme.palette.text.primary, 0.07) : 'transparent',
              '&:hover': { bgcolor: alpha(theme.palette.text.primary, chosen ? 0.07 : 0.04) },
              '&:active': { bgcolor: alpha(theme.palette.text.primary, 0.08) },
              '&:focus-visible': { outline: '2px solid', outlineColor: theme.tokens.focusRing, outlineOffset: -2 },
            })}
          >
            <SigilFace recipient={row.recipient} kind={row.kind} size={40} />
            <Typography variant="body2" noWrap sx={{ maxWidth: '100%', fontWeight: chosen ? 600 : 500 }}>{label}</Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ maxWidth: '100%', fontVariantNumeric: 'tabular-nums' }}><AmountDisplay abbreviate>{row.lastAmount}</AmountDisplay></Typography>
          </ButtonBase>
          <IconButton
            className="forget"
            size="small"
            tabIndex={-1}
            aria-label={t('payments_v2_recent_forget', { name: label })}
            title={t('payments_v2_recent_forget', { name: label })}
            onClick={() => onForget(row)}
            sx={{ position: 'absolute', top: 2, right: 2, p: 0.25, opacity: 0, color: 'text.secondary', '&:focus-visible': { opacity: 1 }, '@media (hover: none)': { opacity: 1 } }}
          ><CloseIcon sx={{ fontSize: 14 }} /></IconButton>
        </Box>
      })}
    </Box>
  </Box>
}
