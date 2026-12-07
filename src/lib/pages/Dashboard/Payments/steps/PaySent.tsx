import React, { type Ref } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { keyframes } from '@emotion/react'
import { Link as RouterLink } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../../components/AmountDisplay'
import Celebration from '../../../../components/Celebration'
import SigilFace from '../../../../components/sigil/SigilFace'
import { PersonAddOutlineIcon } from '../../../../components/icons'
import { tonal } from '../groupStyles'

const pop = keyframes`
  0% { transform: scale(0.7); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
`
const draw = keyframes`from { stroke-dashoffset: 48; } to { stroke-dashoffset: 0; }`

/** A quiet check for every payment (the first one ever gets the Celebration instead). Still under reduced motion. */
function SentCheck() {
  return <Box aria-hidden="true" sx={theme => ({
    width: 64, height: 64, borderRadius: '50%', display: 'grid', placeItems: 'center',
    bgcolor: alpha(theme.palette.success.main, 0.14), color: 'success.main',
    animation: `${pop} 260ms cubic-bezier(0.22, 1, 0.36, 1) both`,
    '& path': { strokeDasharray: 48, animation: `${draw} 300ms ease-out 100ms both` },
    '@media (prefers-reduced-motion: reduce)': { animation: 'none', '& path': { animation: 'none', strokeDasharray: 'none' } },
  })}>
    <svg width={30} height={30} viewBox="0 0 24 24" fill="none"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" /></svg>
  </Box>
}

export interface SentPayment {
  recipient: string
  kind: 'identity' | 'address'
  name: string
  amount: number
  /** what the wallet said about the delivery ("Paid Alice live…", "Sent to their message box") */
  message: string
  photo?: string
  /** not in the address book yet: offer to save them, by this name */
  saveAs?: { name: string }
}

/**
 * Step 4, Sent: a check (the celebration for a wallet's first payment), the amount and who it
 * went to, what the wallet said about delivering it, then Done, View in Activity, Pay again and,
 * for someone not saved yet, Save as contact.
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
  return <Stack spacing={2.5} alignItems="center" sx={{ textAlign: 'center', pt: 1 }}>
    {first ? <Celebration size={64} /> : <SentCheck />}
    <Box>
      <Typography ref={headingRef} id="paystep-sent-title" variant="h4" component="h2" tabIndex={-1} sx={{ outline: 'none' }}>{first ? t('pay_first_sent_title') : t('paystep_sent_title')}</Typography>
      <Typography variant="display" component="p" sx={{ mt: 1, fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{sent.amount}</AmountDisplay></Typography>
      <Stack direction="row" gap={1} alignItems="center" justifyContent="center" sx={{ mt: 1 }}>
        <SigilFace recipient={sent.recipient} kind={sent.kind} photo={sent.photo} size={24} />
        <Typography variant="body1" title={sent.recipient}>{t('paystep_sent_to', { name: sent.name })}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, maxWidth: 420, mx: 'auto', textWrap: 'balance' }}>{sent.message}</Typography>
    </Box>
    <Stack spacing={1.25} sx={{ width: '100%', maxWidth: 360 }}>
      <Button variant="contained" size="large" onClick={onDone}>{t('paystep_done')}</Button>
      <Stack direction="row" gap={1.25}>
        <Button size="large" sx={[{ flex: 1 }, tonal]} onClick={onPayAgain}>{t('payments_v2_recent_title')}</Button>
        <Button size="large" sx={[{ flex: 1 }, tonal]} component={RouterLink} to="/dashboard/activity">{t('paystep_view_activity')}</Button>
      </Stack>
      {sent.saveAs && <Button startIcon={<PersonAddOutlineIcon />} onClick={onSave}>{t('contacts_save_to')}</Button>}
    </Stack>
  </Stack>
}
