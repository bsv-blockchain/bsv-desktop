import React, { type Ref } from 'react'
import { Box, Button, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AmountInput from '../../../../components/AmountInput'
import { NOTE_MAX, validAmount } from '../paymentProtocol'
import { tonal } from '../groupStyles'
import StepHeader from './StepHeader'

/**
 * Get paid, step 1: an amount to ask for and what it's for, both optional (Skip leaves the payer
 * to choose). Step 2 is the code and the link to share, which carry them.
 */
export default function GetPaidAmount({ swapState, headingRef, amount, onAmount, note, onNote, onNext, onSkip }: {
  swapState?: [boolean, (swapped: boolean) => void]
  headingRef: Ref<HTMLHeadingElement>
  amount: number | null
  onAmount: (sats: number | null) => void
  note: string
  onNote: (value: string) => void
  onNext: () => void
  onSkip: () => void
}) {
  const { t } = useTranslation()
  const [invalid, setInvalid] = React.useState(false)
  const ready = !invalid && (amount === null || validAmount(amount))
  const enter = (event: React.KeyboardEvent) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && ready) { event.preventDefault(); onNext() } }
  return <Stack spacing={2.5}>
    <StepHeader ref={headingRef} id="getpaid-amount-title" title={t('paystep_getpaid_amount_title')} step={1} total={2} />
    <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', alignSelf: 'center', maxWidth: 380, textWrap: 'balance' }}>{t('paystep_getpaid_amount_lead')}</Typography>
    <AmountInput swapState={swapState} fullWidth label={t('activity_filters_amount')} valueSats={amount} onChangeSats={(value, bad) => { setInvalid(bad); onAmount(value) }} helperText={t('payy_request_amount_help')} onKeyDown={enter} />
    <TextField fullWidth label={t('payy_note_optional')} value={note} inputProps={{ maxLength: NOTE_MAX }} onChange={event => onNote(event.target.value)} helperText={t('payy_link_note_help')} onKeyDown={enter} />
    <Box sx={{ display: 'flex', gap: 1.5 }}>
      <Button size="large" sx={[{ flex: 1 }, tonal]} onClick={onSkip}>{t('paystep_skip')}</Button>
      <Button size="large" sx={{ flex: 2 }} variant="contained" disabled={!ready} onClick={onNext}>{t('paystep_show_code')}</Button>
    </Box>
  </Stack>
}
