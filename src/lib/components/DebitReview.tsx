import { useEffect, useSyncExternalStore } from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { WalletPermissionsManager } from '@bsv/wallet-toolbox-client'
import { currentReview, subscribeReview } from '../services/reviewedDebit'
import { networkLabel } from '../pages/Dashboard/Payments/paymentProtocol'

export function DebitReview({ manager, chain }: { manager?: WalletPermissionsManager; chain: string }) {
  const review = useSyncExternalStore(subscribeReview, currentReview)
  const { t, i18n } = useTranslation()
  const active = !!review && manager === review.manager
  useEffect(() => {
    if (!active) review?.answer(false)
    return () => review?.answer(false)
  }, [active, review, chain])
  if (!active) return null
  const { recipient, cost, answer } = review
  const removing = review.kind === 'revoke'
  const units = (n: number) => {
    const value = t('autopay_sats', { amount: Math.abs(n).toLocaleString(i18n.language) })
    const text = Math.abs(n) === 1 ? value.replace(/ sats$/, ' sat') : value
    return chain === 'main' ? text : chain.toUpperCase() + ' ' + text
  }
  const lines = [
    ...(removing ? [[t('debit_recovered'), units(cost.recoveredInputs)]] : [[t('paystep_line_amount'), units(cost.requestedOutputs)]]),
    [t('paystep_line_fee'), units(cost.networkFee)],
    [t('activity_known_storage_fee'), units(cost.storageFee)]
  ]
  return <Dialog open fullWidth maxWidth="xs" onClose={() => answer(false)} aria-labelledby="debit-review-title"
    PaperProps={{ sx: { m: 1.5, width: 'calc(100% - 24px)', maxHeight: 'calc(100% - 24px)', overflowWrap: 'anywhere' } }}>
    <DialogTitle id="debit-review-title">
      {removing ? t('perms_revoke_many', { n: review.count }) : t('payy_review_title')}
    </DialogTitle>
    <DialogContent dividers tabIndex={0} role="region" aria-labelledby="debit-review-title">
      <Stack spacing={2}>
        <Box>
          <Typography variant="body2" color="text.secondary">
            {removing ? networkLabel(chain) : t('paystep_line_where') + ' · ' + networkLabel(chain)}{chain === 'main' && ' · BSV'}
          </Typography>
          <Typography component="p" dir="ltr" variant="body2" sx={{ mt: .5, fontFamily: 'monospace' }}>{recipient}</Typography>
        </Box>
        <Box>
          <Typography variant="body2">{t(cost.total < 0 ? 'debit_credit' : 'debit_total')}</Typography>
          <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>{units(cost.total)}</Typography>
        </Box>
        <Stack component="dl" gap={1}>
          {lines.map(([label, amount]) => <Box component="div" key={label} sx={{ display: 'flex', gap: 1, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{amount}</Typography>
          </Box>)}
        </Stack>
      </Stack>
    </DialogContent>
    <DialogActions disableSpacing sx={{ p: 2, gap: 1, flexWrap: 'wrap', '& button': { flex: '1 1 130px', whiteSpace: 'normal', minHeight: 44 } }}>
      <Button autoFocus variant="outlined" onClick={() => answer(false)}>{t('copy_cancel')}</Button>
      <Button variant="contained" color={removing ? 'error' : 'primary'} onClick={() => answer(true)}>
        {removing ? t('perms_revoke') : t('paystep_pay_amount', { amount: units(cost.total) })}
      </Button>
    </DialogActions>
  </Dialog>
}
