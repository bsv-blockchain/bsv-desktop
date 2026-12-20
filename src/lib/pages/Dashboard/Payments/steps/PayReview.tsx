import React, { type Ref } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../../components/AmountDisplay'
import SigilFace from '../../../../components/sigil/SigilFace'
import { AlertCircleOutlineIcon } from '../../../../components/icons'
import { sameRecipient, type KeyCheck } from '../../Contacts/contactsModel'
import { tonal } from '../groupStyles'
import LookAlikeAlert from '../LookAlikeAlert'
import type { RecipientLookalike } from '../recipientCheck'
import { networkLabel, type PaymentTarget } from '../paymentProtocol'
import { fallbackPrompt, type FallbackReason } from '../payFlow'
import StepHeader from './StepHeader'

const row = { bgcolor: (theme: any) => theme.tokens.fillTertiary, borderRadius: 2.5, p: 2 }
const short = (value: string) => `${value.slice(0, 12)}…${value.slice(-6)}`

/** One line of the summary: what it is on the left, the figure on the right. */
function Line({ term, children, strong = false }: { term: string; children: React.ReactNode; strong?: boolean }) {
  return <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2, py: 0.75 }}>
    <Typography component="dt" variant="body2" color={strong ? 'text.primary' : 'text.secondary'} sx={{ fontWeight: strong ? 600 : 400 }}>{term}</Typography>
    <Typography component="dd" variant="body2" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', fontWeight: strong ? 600 : 500, textAlign: 'right', overflowWrap: 'anywhere', minWidth: 0 }}>{children}</Typography>
  </Box>
}

/**
 * Step 3, Review: who (face, name, the key or address in full), the amount and its money value,
 * the network fee, the total, the notes, and every warning in plain words. Pay stays a click on the
 * named button. While a live attempt is reaching them, Back becomes Cancel; when it could not reach
 * them, the review asks before using their message box.
 */
export default function PayReview({ headingRef, review, photo, preview, note, chain, busy, reaching, cancelling, switchingNetwork, fallback, shortOfFunds, error, savedSats, repeat, onRepeat, reviewLookAlike, reviewFirstTime = false, keyCheck, payLabel: plainPayLabel, send, closeReview, onBack, cancelReaching, payNewKey, step, total }: {
  headingRef: Ref<HTMLHeadingElement>
  review: { target: PaymentTarget; amount: number; name: string; request?: unknown }
  photo?: string
  /** the network fee (and whether it is exact), once it is known */
  preview: { fee: number; exact: boolean; over: boolean } | null
  /** the payer's own note */
  note: string
  chain: string
  busy: boolean
  reaching: boolean
  cancelling: boolean
  switchingNetwork: boolean
  fallback: FallbackReason | null
  shortOfFunds: boolean
  error: string
  /** a saved, undelivered payment to the same wallet (its amount, said in sats) */
  savedSats?: string
  repeat?: boolean
  onRepeat: (checked: boolean) => void
  /** who this recipient imitates (recipientCheck.ts): a red warning, and Pay becomes "Pay anyway" */
  reviewLookAlike: RecipientLookalike | null
  /** nobody this wallet paid or saved: a quiet note */
  reviewFirstTime?: boolean
  keyCheck: (KeyCheck & { recipient: string }) | null
  payLabel: string
  send: (viaMessageBox?: boolean) => Promise<void>
  closeReview: () => void
  onBack: () => void
  cancelReaching: () => void
  payNewKey: (newKey: string) => void
  step: number
  total: number
}) {
  const { t } = useTranslation()
  // A look-alike recipient: paying is a deliberate "Pay anyway" (as BSV Browser).
  const payLabel = reviewLookAlike ? t('pay_anyway') : plainPayLabel
  const fee = preview && !preview.over ? preview.fee : null
  return <Stack spacing={2.5}>
    <StepHeader ref={headingRef} id="paystep-review-title" title={t('payy_review_title')} step={step} total={total} onBack={busy ? undefined : onBack} />
    <Box sx={{ textAlign: 'center', pt: 0.5 }}>
      <Typography variant="body2" color="text.secondary">{t('payy_you_send')}</Typography>
      <Typography variant="display" component="p" sx={{ mt: .5, fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{review.amount}</AmountDisplay></Typography>
      <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', minHeight: 20 }}><AmountDisplay counterpart>{review.amount}</AmountDisplay></Typography>
    </Box>
    <Box sx={{ ...row, display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
      <SigilFace recipient={review.target.recipient} kind={review.target.kind} photo={photo} />
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" color="text.secondary">{t(review.target.kind === 'identity' ? 'payy_to_identity' : 'payy_to_address')}</Typography>
        {review.target.kind === 'identity' && review.name !== short(review.target.recipient) && <Typography variant="subtitle1" sx={{ mt: .5 }}>{review.name}</Typography>}
        <Typography variant="body2" sx={{ fontFamily: theme => theme.fonts.mono, mt: .5, wordBreak: 'break-all' }}>{review.target.recipient}</Typography>
      </Box>
    </Box>
    <Box component="dl" sx={{ m: 0, px: 0.5 }}>
      <Line term={t('paystep_line_amount')}><AmountDisplay>{review.amount}</AmountDisplay></Line>
      <Line term={t(preview?.exact ? 'paystep_line_fee' : 'paystep_line_fee_about')}>{fee === null ? '…' : <AmountDisplay>{fee}</AmountDisplay>}</Line>
      <Box sx={{ borderTop: theme => `1px solid ${theme.tokens.hairline}`, my: 0.5 }} />
      <Line term={t('paystep_line_total')} strong>{fee === null ? <AmountDisplay>{review.amount}</AmountDisplay> : <AmountDisplay>{review.amount + fee}</AmountDisplay>}</Line>
      {review.target.kind === 'identity' && review.target.host && <Line term={t('paystep_line_where')}>{review.target.host.replace(/^https?:\/\//, '')}</Line>}
    </Box>
    {review.target.note && <Typography variant="body2" component="p" sx={{ ...row, py: 1.25, overflowWrap: 'anywhere' }}>{t('payy_for', { note: review.target.note })}</Typography>}
    {note && <Typography variant="body2" component="p" sx={{ ...row, py: 1.25, overflowWrap: 'anywhere' }}>{t('paystep_your_note', { note })}</Typography>}
    {review && reviewLookAlike && <LookAlikeAlert address={review.target.recipient} known={reviewLookAlike} />}
    {/* What to check, said once: payments are final. Off mainnet, which network it is, plainly. */}
    {chain !== 'main' && <Alert severity="info">{t('pay_review_test_network', { network: networkLabel(chain) })}</Alert>}
    {reviewFirstTime && <Typography variant="body2" color="text.secondary" role="status">{t('pay_recipient_first_time')}</Typography>}
    <Stack direction="row" gap={1} alignItems="flex-start" sx={{ color: 'text.secondary' }}><AlertCircleOutlineIcon aria-hidden="true" sx={{ fontSize: 18, mt: '1px', flexShrink: 0 }} /><Typography variant="body2">{t('pay_review_final')}</Typography></Stack>
    {savedSats && <Alert severity="warning">{t('payy_saved_exists', { sats: savedSats })}</Alert>}
    {repeat !== undefined && <FormControlLabel sx={{ mx: 0 }} control={<Checkbox checked={repeat} disabled={busy} onChange={event => onRepeat(event.target.checked)} />} label={t('pay_inbox_repeat')} />}
    {review && keyCheck?.result === 'changed' && sameRecipient(keyCheck.recipient, review.target.recipient) && <Alert severity="warning" action={<Button color="inherit" size="small" disabled={busy} onClick={() => payNewKey(keyCheck.newKey)}>{t('contacts_key_use_new')}</Button>}>{t('contacts_key_changed', { name: review.name, certified: keyCheck.newName })}</Alert>}
    {fallback && review && <Alert severity="warning">{fallbackPrompt(fallback, review.name)}</Alert>}
    {shortOfFunds && <Alert severity="warning" id="payments-review-funds">{t('pay_insufficient_funds')}</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, '& button': { minWidth: 'min(100%, 140px)', whiteSpace: 'normal' } }}>{fallback
      ? <><Button size="large" sx={[{ flex: 1 }, tonal]} disabled={busy} onClick={closeReview}>{t('msgbox_cancel')}</Button><Button size="large" sx={{ flex: 1 }} variant="contained" disabled={busy || switchingNetwork || shortOfFunds || repeat === false} aria-describedby={shortOfFunds ? 'payments-review-funds' : undefined} onClick={() => void send(true)}>{busy ? t('payy_sending') : t('payy_send_to_box')}</Button></>
      : <>{reaching && <Button size="large" sx={[{ flex: 1 }, tonal]} disabled={cancelling} onClick={cancelReaching}>{cancelling ? t('payy_cancelling') : t('msgbox_cancel')}</Button>}<Button size="large" sx={{ flex: 2 }} variant="contained" color={reviewLookAlike ? 'error' : 'primary'} disabled={busy || switchingNetwork || shortOfFunds || repeat === false} aria-describedby={shortOfFunds ? 'payments-review-funds' : undefined} onClick={() => void send()}>{busy ? reaching ? t('payy_reaching', { name: review?.name }) : t('payy_sending') : payLabel}</Button></>}
    </Box>
  </Stack>
}
