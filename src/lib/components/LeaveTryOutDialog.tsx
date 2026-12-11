/**
 * Leaving a try-out wallet (one opened with "Try out BSV Browser first") for a wallet of your own:
 * create a new one, or use one you already have.
 *
 * - Empty (or only a few sats, or test coins): removed from this computer after one confirmation,
 *   and the app opens straight on the Create or Restore screen (GREETER_START_KEY).
 * - Holds money, going to create: it already is a new wallet, so the way is to keep it (back it up).
 * - Holds money, going to a wallet you have: move the money there first, as a payment to that
 *   wallet's identity key of all it can send after the fee (Pay's Max; reviewed like any payment);
 *   then start over and restore it.
 *
 * Unlike "Remove this wallet" there's nothing to type: an empty try-out wallet has nothing to lose,
 * and one with money is never removed from here.
 */
import { useContext, useEffect, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Alert, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from './identifier/IdentifierTerm'

import { getWalletService } from '../hooks/useWalletService'
import { loadAccountBalance } from '../utils/loadAccountBalance'
import { WalletContext } from '../WalletContext'
import AmountDisplay from './AmountDisplay'
import { RefreshIcon } from './icons'
import { plainWalletError } from '../utils/walletErrors'

/** sessionStorage: which screen the welcome opens on after starting over ('create' | 'import'). */
export const GREETER_START_KEY = 'greeterStart'
/**
 * A try-out wallet with no more than this counts as empty: a few sats are hardly worth moving and
 * barely cover the fee. "Move my money" keeps nothing back: Pay works out the most it can send
 * (`amount=max`, see Payments/payMax.ts), so only the network fee stays behind.
 */
export const TRY_OUT_FEE_ALLOWANCE = 500

export type LeaveTarget = 'create' | 'import'
const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/i

export default function LeaveTryOutDialog({ open, onClose, target, onKeep }: {
  open: boolean
  onClose: () => void
  /** where to go: create a new wallet, or one you already have; unset = the welcome screen */
  target?: LeaveTarget
  /** "Keep this wallet": open the backup sheet */
  onKeep?: () => void
}) {
  const { t } = useTranslation()
  const history = useHistory()
  const { managers, adminOriginator, chain } = useContext(WalletContext)
  const [balance, setBalance] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [destination, setDestination] = useState('')

  useEffect(() => {
    if (!open) return
    setBalance(null); setError(''); setDestination('')
    const wallet = managers.permissionsManager
    if (!wallet) return
    let alive = true
    void loadAccountBalance(wallet, adminOriginator).then(amount => { if (alive) setBalance(amount ?? 0) }).catch(() => { if (alive) setBalance(null) })
    return () => { alive = false }
  }, [open, managers.permissionsManager, adminOriginator])

  const testCoins = chain !== 'main'
  const checked = balance !== null
  // Test coins are worth nothing, and a few sats can't pay a fee to be moved: neither holds you back.
  const funded = checked && !testCoins && balance! > TRY_OUT_FEE_ALLOWANCE
  const leftover = checked && balance! > 0 && !funded

  const startOver = async () => {
    if (busy || !checked || funded) return
    setBusy(true); setError('')
    try {
      await getWalletService().removeWalletFromDevice()
      try { if (target) sessionStorage.setItem(GREETER_START_KEY, target) } catch { /* the welcome screen, then */ }
      window.location.hash = '#/'
      window.location.reload()
    } catch (problem) {
      setError(plainWalletError((problem as Error).message || '', t) || t('tryout_leave_failed'))
      setBusy(false)
    }
  }
  const moveMoney = () => {
    const key = destination.trim()
    if (!IDENTITY_KEY.test(key) || !balance) return
    onClose()
    history.push(`/dashboard/payments?tab=send&to=${encodeURIComponent(key.toLowerCase())}&amount=max`)
  }

  const title = target === 'create' ? t('tryout_leave_create_title') : target === 'import' ? t('tryout_leave_import_title') : t('tryout_leave_title')
  const body = !checked ? t('tryout_leave_checking')
    : funded && target === 'import' ? <Trans i18nKey="tryout_leave_move_body" components={{ id: <IdentifierTerm /> }} />
    : funded ? t('tryout_leave_keep_body')
    : testCoins ? t('tryout_leave_test_body')
    : target === 'create' ? t('tryout_leave_create_body') : target === 'import' ? t('tryout_leave_import_body') : t('tryout_leave_body')
  const tonal = { color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillSecondary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fill } }

  return <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="leave-tryout-title" aria-describedby="leave-tryout-body" PaperProps={{ sx: { borderRadius: 6, p: 1 } }}>
    <DialogContent>
      <Stack spacing={1.5} alignItems="center" sx={{ textAlign: 'center' }}>
        <RefreshIcon aria-hidden="true" sx={{ fontSize: 36, color: 'text.secondary' }} />
        <Typography id="leave-tryout-title" variant="h4" component="h2">{title}</Typography>
        <Typography id="leave-tryout-body" variant="body2" color="text.secondary" sx={{ textWrap: 'balance' }}>{body}</Typography>
        {funded && <Alert severity="warning" sx={{ alignSelf: 'stretch', textAlign: 'left' }}>{t('tryout_leave_funded_amount')} <AmountDisplay>{balance!}</AmountDisplay></Alert>}
        {leftover && <Typography variant="caption" color="text.secondary">{t('tryout_leave_leftover')} <AmountDisplay>{balance!}</AmountDisplay></Typography>}
        {funded && target === 'import' && <TextField fullWidth size="small" label={t('tryout_leave_identity_label')} helperText={t('tryout_leave_identity_hint')} value={destination} onChange={event => setDestination(event.target.value)}
          error={!!destination.trim() && !IDENTITY_KEY.test(destination.trim())} inputProps={{ spellCheck: false, autoComplete: 'off' }} sx={{ textAlign: 'left' }} />}
        {error && <Alert severity="error" sx={{ alignSelf: 'stretch', textAlign: 'left' }}>{error}</Alert>}
      </Stack>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, flexWrap: 'wrap', '& > *': { flex: '1 1 0' } }}>
      <Button onClick={onClose} disabled={busy} sx={tonal}>{t('tryout_leave_cancel')}</Button>
      {funded && target === 'import'
        ? <Button variant="contained" onClick={moveMoney} disabled={!IDENTITY_KEY.test(destination.trim())}>{t('tryout_leave_move')}</Button>
        : funded
          ? <Button variant="contained" onClick={() => { onClose(); onKeep?.() }}>{t('tryout_leave_keep')}</Button>
          : <Button variant="contained" onClick={() => void startOver()} disabled={busy || !checked}>{busy ? t('tryout_leave_busy') : target === 'create' ? t('tryout_leave_create_confirm') : target === 'import' ? t('tryout_leave_import_confirm') : t('tryout_leave_confirm')}</Button>}
    </DialogActions>
  </Dialog>
}
