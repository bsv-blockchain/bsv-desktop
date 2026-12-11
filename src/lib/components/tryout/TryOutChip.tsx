/** "Try-out" (or "Test coins"), beside the wallet's name wherever it's shown, while the wallet is a try-out wallet. */
import { Box } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'

import { useTryOut } from './useTryOut'

export default function TryOutChip({ size = 'small' }: { size?: 'small' | 'medium' }) {
  const { t } = useTranslation()
  const { tryOut, testCoins } = useTryOut()
  if (!tryOut) return null
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, px: size === 'small' ? 0.75 : 1, height: size === 'small' ? 20 : 24, borderRadius: 999,
    typography: 'caption', fontWeight: 600, lineHeight: 1, whiteSpace: 'nowrap',
    color: theme => theme.tokens.warning, bgcolor: theme => alpha(theme.tokens.warning, 0.14) }}>
    {testCoins ? t('tryout_chip_test') : t('tryout_chip')}
  </Box>
}
