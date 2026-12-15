/**
 * Home, while the wallet is a try-out wallet: what it is, and the three ways on from here, as
 * equal choice tiles (icon, what it does, one line on what happens), the recommended one first
 * and filled.
 *
 *   real coins   Keep this wallet (back it up, here) · Create a new wallet · I already have a wallet
 *   test coins   Get free test BSV (the faucet, with Get paid open for an address) · Create a real
 *                wallet · I already have a wallet
 *
 * On real coins a quiet link under the choices offers free test coins instead: it switches this
 * wallet to the test network and opens the faucet (the welcome screen has just one "Try it now").
 *
 * Leaving goes through LeaveTryOutDialog, which never strands money.
 */
import { useContext, useState, type ReactNode } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, ButtonBase, CircularProgress, Paper, Stack, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'

import { openUrl } from '../../utils/openUrl'
import { toast } from '../../utils/toast'
import { WalletContext } from '../../WalletContext'
import { AddCircleOutlineIcon, ArrowForwardIcon, DownloadOutlineIcon, KeyOutlineIcon, OpenOutlineIcon, ShieldCheckmarkOutlineIcon } from '../icons'
import LeaveTryOutDialog, { type LeaveTarget } from '../LeaveTryOutDialog'
import TryOutBackupSheet from './TryOutBackupSheet'
import TryOutChip from './TryOutChip'
import { FAUCET_URL, useTryOut } from './useTryOut'

function Choice({ icon, title, hint, onClick, primary = false, external = false }: { icon: ReactNode; title: string; hint: string; onClick: () => void; primary?: boolean; external?: boolean }) {
  return <ButtonBase onClick={onClick} focusRipple
    sx={theme => ({
      display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', gap: 1, p: 2, minHeight: 116, borderRadius: 3, width: '100%',
      color: primary ? theme.palette.background.paper : theme.palette.text.primary,
      bgcolor: primary ? theme.palette.text.primary : theme.tokens.fillTertiary,
      transition: 'background-color 150ms ease, transform 150ms ease',
      '&:hover': { bgcolor: primary ? alpha(theme.palette.text.primary, 0.88) : theme.tokens.fillSecondary, '& .choice-arrow': { transform: 'translateX(2px)' } },
      '&:active': { transform: 'scale(0.99)' },
      '&.Mui-focusVisible': { outline: `2px solid ${theme.tokens.focusRing}`, outlineOffset: 2 },
    })}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ width: '100%' }}>
      <Box aria-hidden sx={{ display: 'flex', '& svg': { fontSize: 24 } }}>{icon}</Box>
      {external
        ? <OpenOutlineIcon aria-hidden="true" sx={{ fontSize: 16, opacity: 0.7 }} />
        : <ArrowForwardIcon className="choice-arrow" aria-hidden="true" sx={{ fontSize: 16, opacity: 0.7, transition: 'transform 150ms ease' }} />}
    </Stack>
    <Box>
      <Typography variant="subtitle2" sx={{ color: 'inherit', lineHeight: 1.3 }}>{title}</Typography>
      <Typography variant="caption" sx={{ display: 'block', mt: 0.25, color: 'inherit', opacity: 0.72, textWrap: 'pretty' }}>{hint}</Typography>
    </Box>
  </ButtonBase>
}

export default function TryOutCard() {
  const { t } = useTranslation()
  const history = useHistory()
  const { tryOut, testCoins } = useTryOut()
  const [keepOpen, setKeepOpen] = useState(false)
  const [leaving, setLeaving] = useState<LeaveTarget | null>(null)
  const { networkSettings, applyNetworkSettings, switchingNetwork } = useContext(WalletContext)
  const [switching, setSwitching] = useState(false)
  if (!tryOut) return null
  const getTestCoins = () => { history.push('/dashboard/payments?tab=receive'); void openUrl(FAUCET_URL) }
  // Real coins → the test network, then straight to the faucet with an address ready.
  const tryTestCoins = async () => {
    if (switching || switchingNetwork) return
    setSwitching(true)
    try {
      await applyNetworkSettings('test', networkSettings.test)
      getTestCoins()
    } catch {
      toast.error(t('tryout_card_try_test_failed'))
    } finally { setSwitching(false) }
  }

  return <Paper component="section" aria-labelledby="tryout-card-title" elevation={0} sx={{ p: { xs: 2.5, md: 3 }, borderRadius: 4, bgcolor: 'background.paper' }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 0.5 }}>
      <Typography id="tryout-card-title" variant="h5" component="h2">{t('tryout_card_title')}</Typography>
      <TryOutChip />
    </Stack>
    <Typography variant="body2" color="text.secondary" sx={{ textWrap: 'pretty' }}>{testCoins ? t('tryout_card_body_test') : t('tryout_card_body')}</Typography>

    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, mt: 2.5, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 1.25 }}>
      <li>{testCoins
        ? <Choice primary external icon={<DownloadOutlineIcon />} title={t('tryout_card_get_test_coins')} hint={t('tryout_card_get_test_coins_hint')} onClick={getTestCoins} />
        : <Choice primary icon={<ShieldCheckmarkOutlineIcon />} title={t('tryout_card_keep')} hint={t('tryout_card_keep_hint')} onClick={() => setKeepOpen(true)} />}</li>
      <li><Choice icon={<AddCircleOutlineIcon />} title={testCoins ? t('tryout_card_create_real') : t('tryout_card_create')} hint={t('tryout_card_create_hint')} onClick={() => setLeaving('create')} /></li>
      <li><Choice icon={<KeyOutlineIcon />} title={t('tryout_card_import')} hint={t('tryout_card_import_hint')} onClick={() => setLeaving('import')} /></li>
    </Box>

    {!testCoins && <Box sx={{ mt: 1.5, textAlign: 'center' }}>
      <Button size="small" onClick={() => void tryTestCoins()} disabled={switching || switchingNetwork} aria-describedby="tryout-test-hint"
        sx={{ color: 'text.secondary', fontWeight: 500, textDecoration: 'underline', textUnderlineOffset: '3px', textDecorationColor: theme => alpha(theme.palette.text.secondary, 0.4), '&:hover': { bgcolor: 'transparent', textDecorationColor: 'currentColor' } }}>
        {switching ? <><CircularProgress size={14} color="inherit" aria-hidden="true" sx={{ mr: 1 }} />{t('tryout_card_try_test')}</> : t('tryout_card_try_test')}
      </Button>
      <Typography id="tryout-test-hint" variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t('tryout_card_try_test_hint')}</Typography>
    </Box>}
    <TryOutBackupSheet open={keepOpen} onClose={() => setKeepOpen(false)} />
    <LeaveTryOutDialog open={!!leaving} target={leaving ?? undefined} onClose={() => setLeaving(null)} onKeep={() => setKeepOpen(true)} />
  </Paper>
}
