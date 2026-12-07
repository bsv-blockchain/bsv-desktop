/**
 * Home, while the wallet is a try-out wallet: what it is, and the ways on from here.
 *
 *   real coins   Keep this wallet (back it up, here) · Create a new wallet · I already have a wallet
 *   test coins   Get free test BSV (the faucet, with Get paid open for an address) · Create a real
 *                wallet · I already have a wallet
 *
 * Leaving goes through LeaveTryOutDialog, which never strands money.
 */
import { useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { openUrl } from '../../utils/openUrl'
import { ArrowForwardIcon, OpenOutlineIcon, ShieldCheckmarkOutlineIcon } from '../icons'
import LeaveTryOutDialog, { type LeaveTarget } from '../LeaveTryOutDialog'
import TryOutBackupSheet from './TryOutBackupSheet'
import TryOutChip from './TryOutChip'
import { FAUCET_URL, useTryOut } from './useTryOut'

export default function TryOutCard() {
  const { t } = useTranslation()
  const history = useHistory()
  const { tryOut, testCoins } = useTryOut()
  const [keepOpen, setKeepOpen] = useState(false)
  const [leaving, setLeaving] = useState<LeaveTarget | null>(null)
  if (!tryOut) return null
  const tonal = { color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillSecondary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fill } }
  const getTestCoins = () => { history.push('/dashboard/payments?tab=receive'); void openUrl(FAUCET_URL) }

  return <Paper component="section" aria-labelledby="tryout-card-title" elevation={0} sx={{ p: { xs: 2.5, md: 3 }, borderRadius: 4, bgcolor: 'background.paper' }}>
    <Stack direction={{ xs: 'column', md: 'row' }} gap={2.5} alignItems={{ md: 'center' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 0.5 }}>
          <Typography id="tryout-card-title" variant="h5" component="h2">{t('tryout_card_title')}</Typography>
          <TryOutChip />
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '62ch', textWrap: 'pretty' }}>{testCoins ? t('tryout_card_body_test') : t('tryout_card_body')}</Typography>
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ flexShrink: 0 }}>
        {testCoins
          ? <Button variant="contained" endIcon={<OpenOutlineIcon sx={{ fontSize: 16 }} />} onClick={getTestCoins}>{t('tryout_card_get_test_coins')}</Button>
          : <Button variant="contained" startIcon={<ShieldCheckmarkOutlineIcon />} onClick={() => setKeepOpen(true)}>{t('tryout_card_keep')}</Button>}
        <Button onClick={() => setLeaving('create')} endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />} sx={tonal}>{testCoins ? t('tryout_card_create_real') : t('tryout_card_create')}</Button>
        <Button onClick={() => setLeaving('import')} sx={tonal}>{t('tryout_card_import')}</Button>
      </Stack>
    </Stack>
    <TryOutBackupSheet open={keepOpen} onClose={() => setKeepOpen(false)} />
    <LeaveTryOutDialog open={!!leaving} target={leaving ?? undefined} onClose={() => setLeaving(null)} onKeep={() => setKeepOpen(true)} />
  </Paper>
}
