import { useState } from 'react'
import { Box, ButtonBase, Stack, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import CopyButton from '../CopyButton'
import { ChevronDownIcon } from '../icons'
import { groupedIdentifier, identonym } from './identityDisplay'

/** The grouped string is display-only. Hover, keyboard focus or a tap reveals the full value. */
export default function IdentifierRow({ value, transaction = false, showName = false, own = false, copyLabel, copiedMessage }: {
  value: string; transaction?: boolean; showName?: boolean; own?: boolean; copyLabel?: string; copiedMessage?: string
}) {
  const { t } = useTranslation()
  const [revealed, reveal] = useState('')
  const open = revealed === value
  const label = t(transaction ? 'activity_v2_txid' : 'contacts_kind_identity_key')
  return <Box sx={{ minWidth: 0, maxWidth: '100%' }}>
    {showName && <Typography variant="caption" component="div" color="text.secondary"><bdi dir="ltr">{identonym(value)}</bdi>{own && <> · {t('identity_derived')}</>}</Typography>}
    <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap">
      <Tooltip title={open ? '' : <Box dir="ltr" sx={{ overflowWrap: 'anywhere', fontFamily: theme => theme.fonts.mono }}>{value}</Box>} describeChild>
        <ButtonBase aria-expanded={open} aria-label={label + ' ' + groupedIdentifier(value)} onClick={() => reveal(open ? '' : value)}
          sx={{ gap: 0.5, py: 0.5, borderRadius: 1, color: 'text.secondary', '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing } }}>
          <Typography dir="ltr" variant="caption" component="span" noWrap sx={{ fontFamily: theme => theme.fonts.mono }}>{groupedIdentifier(value)}</Typography>
          <ChevronDownIcon aria-hidden sx={{ fontSize: 14, transform: open ? 'rotate(180deg)' : 'none' }} />
        </ButtonBase>
      </Tooltip>
      <CopyButton value={value} copiedMessage={copiedMessage} label={copyLabel ?? t(transaction ? 'a11y_copy_txid' : 'contacts_copy_key')} />
    </Stack>
    {open && <Typography dir="ltr" component="div" variant="caption" sx={{ overflowWrap: 'anywhere', fontFamily: theme => theme.fonts.mono, userSelect: 'all', textAlign: 'left' }}>{value}</Typography>}
  </Box>
}
