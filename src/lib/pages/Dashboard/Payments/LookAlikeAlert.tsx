import { Alert, Box, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import { splitDifference, type AddressParts } from './lookAlike'

/** One address in full, its differing middle marked (tinted and underlined, so not by colour alone). */
function MarkedAddress({ parts }: { parts: AddressParts }) {
  return <Typography component="dd" variant="body2" sx={{ m: 0, fontFamily: theme => (theme as any).fonts?.mono, wordBreak: 'break-all' }}>
    {parts.start}
    <Box component="mark" sx={theme => ({ color: 'inherit', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3, bgcolor: alpha(theme.palette.warning.main, 0.28), borderRadius: 0.5, px: '1px' })}>{parts.middle}</Box>
    {parts.end}
  </Typography>
}

/**
 * Says that the address being paid looks like one this wallet used before but differs
 * (address poisoning), with both in full and the differing middle marked (see lookAlike.ts).
 */
export default function LookAlikeAlert({ address, known }: { address: string; known: string }) {
  const { t } = useTranslation()
  const [paying, before] = splitDifference(address, known)
  return <Alert severity="warning" sx={{ '& .MuiAlert-message': { minWidth: 0, width: '100%' } }}>
    <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('payy_lookalike')}</Typography>
    <Box component="dl" sx={{ m: 0, mt: 1, display: 'grid', gap: 0.75 }}>
      <Box><Typography component="dt" variant="caption" color="text.secondary">{t('payy_lookalike_paying')}</Typography><MarkedAddress parts={paying} /></Box>
      <Box><Typography component="dt" variant="caption" color="text.secondary">{t('payy_lookalike_known')}</Typography><MarkedAddress parts={before} /></Box>
    </Box>
  </Alert>
}
