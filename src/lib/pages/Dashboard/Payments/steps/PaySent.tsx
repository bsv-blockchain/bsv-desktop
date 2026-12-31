import React, { useEffect, useState, type Ref } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link as RouterLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TimeOutlineIcon } from '../../../../components/icons'
import AmountDisplay from '../../../../components/AmountDisplay'
import Celebration, { CELEBRATION_DONE_MS, CELEBRATION_EASE } from '../../../../components/Celebration'
import SigilFace from '../../../../components/sigil/SigilFace'
import type { pendingReceipt } from '../directReceipts'
import { playPaymentSound } from '../../../../sounds/playPaymentSound'

/** Beat two: the tone, just behind the mark (mobile's TONE_DELAY_MS). Sequencing, not animation. */
const TONE_DELAY_MS = 120

const settle = keyframes`
  0% { transform: translateY(8px); opacity: 0; }
  100% { transform: translateY(0); opacity: 1; }
`
const fade = keyframes`from { opacity: 0; } to { opacity: 1; }`
const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export interface SentPayment {
  recipient: string
  kind: 'identity' | 'address'
  name: string
  amount: number
  /** what the wallet said about the delivery ("Paid Alice live…", "Sent to their message box") */
  message: string
  pendingTitle?: ReturnType<typeof pendingReceipt>
  photo?: string
  /** not in the address book yet: offer to save them, by this name */
  saveAs?: { name: string }
}

/**
 * A pending handoff shows the clock and the next step immediately.
 * Only a completed payment gets the drawn check (Celebration,
 * 88px), "Payment sent" (the first payment ever says so), the amount as the focal figure, who it
 * went to with Save as a contact for someone not saved yet, what the wallet said about delivering
 * it, then Done, the one accent control, once the mark has landed. Pay again and View in Activity
 * stay as quiet text buttons. The send tone plays just behind the mark (Settings → Payment sounds);
 * the words say the same thing, and the page moves focus to the title and announces the step.
 */
export default function PaySent({ headingRef, sent, first, onDone, onPayAgain, onSave }: {
  headingRef: Ref<HTMLHeadingElement>
  sent: SentPayment
  first: boolean
  onDone: () => void
  onPayAgain: () => void
  onSave: () => void
}) {
  const { t } = useTranslation()
  // Done appears once the mark has landed (straight away under reduced motion): a button already
  // there while the check draws invites a click through the moment. It keeps its space meanwhile.
  const [ready, setReady] = useState(() => !!sent.pendingTitle || reducedMotion())
  useEffect(() => {
    if (sent.pendingTitle) return
    const tone = setTimeout(() => playPaymentSound('send'), TONE_DELAY_MS)
    const landed = ready ? undefined : setTimeout(() => setReady(true), CELEBRATION_DONE_MS)
    return () => { clearTimeout(tone); if (landed) clearTimeout(landed) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return <Stack alignItems="center" justifyContent="center" sx={{ textAlign: 'center', minHeight: 420, py: 3 }}>
    {sent.pendingTitle ? <TimeOutlineIcon aria-hidden sx={{ fontSize: 60, color: 'text.secondary' }} /> : <Celebration size={88} />}
    <Typography ref={headingRef} id="paystep-sent-title" variant="h4" component="h2" aria-describedby={sent.message ? 'paystep-sent-message' : undefined} tabIndex={-1} sx={{ mt: 4, fontWeight: 700, outline: 'none', textWrap: 'balance' }}>{sent.pendingTitle ? t(sent.pendingTitle) : <>{first ? t('pay_first_sent_title') : t('paysent_title')}</>}</Typography>
    {/* The focal figure. Everything else on this screen is a label. */}
    <Typography component="p" sx={{
      mt: 1, mb: 1, fontSize: 44, lineHeight: '52px', fontWeight: 700, fontVariantNumeric: 'tabular-nums', maxWidth: '100%', overflowWrap: 'anywhere',
      animation: `${settle} 320ms ${CELEBRATION_EASE} both`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}><AmountDisplay>{sent.amount}</AmountDisplay></Typography>
    <Stack direction="row" gap={1} alignItems="center" justifyContent="center" sx={{ maxWidth: '100%' }}>
      <SigilFace recipient={sent.recipient} kind={sent.kind} photo={sent.photo} size={24} />
      <Typography variant="body1" color="text.secondary" title={sent.recipient} sx={{ minWidth: 0, overflowWrap: 'anywhere', textWrap: 'balance' }}>{t('paystep_sent_to', { name: sent.name })}</Typography>
    </Stack>
    {/* A text button under the name, not a second filled control: Done stays the one accent control. */}
    {sent.saveAs && <Button onClick={onSave} sx={{ mt: 0.5, minHeight: 44, px: 2, fontWeight: 600 }}>{t('pay_save_as_contact')}</Button>}
    {sent.message && <Typography id="paystep-sent-message" variant="body2" color="text.secondary" sx={{ mt: 1.5, maxWidth: 420, mx: 'auto', textWrap: 'balance' }}>{sent.message}</Typography>}
    <Stack spacing={0.5} alignItems="center" sx={{
      mt: 4, width: '100%', maxWidth: 360, visibility: ready ? 'visible' : 'hidden',
      animation: ready ? `${fade} 200ms ${CELEBRATION_EASE} both` : 'none', '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
    }}>
      <Button variant="contained" size="large" fullWidth onClick={onDone} sx={{ borderRadius: '12px', py: 1.5, fontWeight: 600 }}>{t('paystep_done')}</Button>
      <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
        {!sent.pendingTitle && <Button onClick={onPayAgain}>{t('payments_v2_recent_title')}</Button>}
        <Button component={RouterLink} to="/dashboard/activity">{t('paystep_view_activity')}</Button>
      </Stack>
    </Stack>
  </Stack>
}
