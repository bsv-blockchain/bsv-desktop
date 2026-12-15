/**
 * Payment and request cards in a chat.
 *
 * - A payment card says who paid whom. Yours, and one to you that your wallet has confirmed,
 *   read plainly in green ("Ann paid you"). One your wallet hasn't confirmed reads "Ann says
 *   they paid you 1,000 sats" in neutral colours, with "Not confirmed by your wallet yet"; so does
 *   one between two other people, which can't be checked here (messagesModel `paymentView`).
 * - A card made by a command (/pay, /tip) shows its line as a pill: the verb, the recipient's face
 *   and @name, the amount and the memo. Choosing it opens the details (amount, note, transaction).
 * - A request card (/request) says who asks whom for how much, the memo, and its status: Waiting,
 *   Paid (which goes to the payment) or Cancelled. The person asked gets Pay.
 */
import { useState, type ReactNode } from 'react'
import { Box, Button, ButtonBase, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { useAmountFormat } from '../../../components/permissions/hooks'
import { CheckmarkCircleIcon, CopyOutlineIcon, HourglassOutlineIcon, RemoveCircleOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import type { ChatMessage } from '../../../services/messaging/messenger'
import { fiatLabel, requestStatus } from './commandModel'
import { paymentView } from './messagesModel'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { kindOf } from './names'
import { copyText } from './WorkspaceSheets'

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

interface Common { m: ChatMessage; me: string; nameOf: (key: string) => string; faceOf: FaceOf; radius?: string }

export function PaymentCardView ({ m, me, nameOf, faceOf, radius = '16px' }: Common) {
  const { t } = useTranslation()
  const { text: amountText } = useAmountFormat()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const p = m.payment!
  const view = paymentView(p, m.own, me)
  const who = (key: string) => (key === me ? t('msg_you') : nameOf(key))
  const line = view.key === 'msg_payment_you_paid' ? t('msg_payment_you_paid', { name: nameOf(p.to) })
    : view.key === 'msg_payment_paid_you' ? t('msg_payment_paid_you', { name: nameOf(m.person) })
    : view.key === 'msg_payment_claims_you' ? t('msg_payment_claims_you', { name: nameOf(m.person), amount: amountText(p.sats) })
    : t('msg_payment_claims_other', { name: nameOf(m.person), to: who(p.to), amount: amountText(p.sats) })
  const tint = (theme: any) => (view.verified ? alpha(theme.tokens.success, 0.12) : theme.tokens.fillSecondary)
  const edge = (theme: any) => (view.verified ? alpha(theme.tokens.success, 0.3) : theme.tokens.separator)
  const unconfirmed = !view.verified && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.5, color: 'text.secondary' }}>
    <WarningOutlineIcon sx={{ fontSize: 13 }} /><Typography variant="caption" sx={{ fontSize: 11 }}>{t('msg_payment_unconfirmed')}</Typography>
  </Stack>

  const details = <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} slotProps={{ paper: { role: 'dialog', 'aria-label': t('msg_cmd_details'), sx: { width: 320, p: 2, borderRadius: 3 } } as any }}>
    <Typography variant="caption" color="text.secondary" fontWeight={600} component="p">{line}</Typography>
    <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', my: 0.5 }}><AmountDisplay>{p.sats}</AmountDisplay></Typography>
    {p.memo && <Typography variant="body2" sx={{ mb: 1, overflowWrap: 'anywhere' }}>{p.memo}</Typography>}
    {p.txid && <Stack direction="row" alignItems="center" gap={0.5}>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{t('msg_cmd_txid')}</Typography>
      <Typography variant="caption" noWrap title={p.txid} sx={{ fontFamily: MONO, fontSize: 11, flex: 1, minWidth: 0 }}>{p.txid}</Typography>
      <Tooltip title={t('msg_copy_text')}><IconButton size="small" aria-label={t('msg_cmd_copy_txid')} onClick={() => void copyText(p.txid!, t)}><CopyOutlineIcon sx={{ fontSize: 15 }} /></IconButton></Tooltip>
    </Stack>}
    {unconfirmed}
  </Popover>

  if (p.verb) {
    // The command line, legible: verb, recipient's face and @name, amount, memo.
    return <Box sx={{ display: 'inline-block', maxWidth: '100%' }}>
      <ButtonBase onClick={event => setAnchor(event.currentTarget)} aria-haspopup="dialog" aria-label={`${line}${p.memo ? `, ${p.memo}` : ''}`}
        sx={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75, px: 1.25, py: 0.75, borderRadius: radius, textAlign: 'left', border: '1px solid', borderColor: edge, bgcolor: tint,
          '&:hover': { borderColor: 'text.secondary' }, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 2 } }}>
        <Box component="span" aria-hidden sx={{ fontFamily: MONO, fontSize: 12, fontWeight: 700, color: 'text.secondary' }}>/{p.verb}</Box>
        <Box component="span" aria-hidden sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 600, fontSize: 14, color: p.to !== me && kindOf(nameOf, p.to) === 'generated' ? 'text.secondary' : 'text.primary' }}>
          <PersonAvatar person={p.to} me={me} size={18} faceOf={faceOf} />@{p.to === me ? t('msg_you') : nameOf(p.to)}
        </Box>
        <Box component="span" aria-hidden sx={{ fontWeight: 700, fontSize: 14, fontVariantNumeric: 'tabular-nums', color: view.verified ? 'success.main' : 'text.primary' }}><AmountDisplay>{p.sats}</AmountDisplay></Box>
        {p.memo && <Box component="span" aria-hidden sx={{ fontSize: 14, color: 'text.primary', overflowWrap: 'anywhere' }}>{p.memo}</Box>}
      </ButtonBase>
      {!view.verified && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25, fontSize: 11 }}>{line}</Typography>}
      {unconfirmed}
      {details}
    </Box>
  }

  return <Box sx={{ px: 2, py: 1.5, borderRadius: radius, minWidth: 180, bgcolor: tint, border: '1px solid', borderColor: edge }}>
    <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ display: 'block' }}>{line}</Typography>
    {view.verified && <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{p.sats}</AmountDisplay></Typography>}
    {p.memo && <Typography variant="body2" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{p.memo}</Typography>}
    {unconfirmed}
  </Box>
}

export function RequestCardView ({ m, me, nameOf, faceOf, radius = '16px', onPay, onOpenPayment }: Common & { onPay: (m: ChatMessage) => void; onOpenPayment: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const { text: amountText } = useAmountFormat()
  const r = m.request!
  const status = requestStatus(r)
  // In the unit picked in Settings, as amounts read everywhere else in the app.
  const amount = amountText(r.sats)
  const title = m.own ? t('msg_cmd_request_you_asked', { payer: nameOf(r.to), amount })
    : r.to === me ? t('msg_cmd_request_asks_you', { name: nameOf(m.person), amount })
    : t('msg_cmd_request_asks', { name: nameOf(m.person), payer: nameOf(r.to), amount })
  const fiat = r.fiat ? fiatLabel(r.fiat, i18n.language) : ''
  const chip = (icon: ReactNode, label: string, tone?: 'success') => <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: tone === 'success' ? 'success.main' : 'text.secondary' }}>
    {icon}<Typography variant="caption" fontWeight={700}>{label}</Typography>
  </Stack>
  return <Box sx={{ px: 2, py: 1.5, borderRadius: radius, minWidth: 220, maxWidth: 380, bgcolor: theme => theme.tokens.fillTertiary, border: '1px solid', borderColor: theme => theme.tokens.separator }}>
    <Stack direction="row" alignItems="center" gap={1}>
      <PersonAvatar person={r.to} me={me} size={22} faceOf={faceOf} />
      <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ flex: 1, minWidth: 0 }}>{title}</Typography>
    </Stack>
    <Typography variant="h5" component="p" sx={{ mt: 0.5, fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{r.sats}</AmountDisplay>{fiat && <Box component="span" sx={{ ml: 1, fontSize: 14, color: 'text.secondary' }}>({fiat})</Box>}</Typography>
    {r.memo && <Typography variant="body2" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>{r.memo}</Typography>}
    <Stack direction="row" alignItems="center" gap={1} sx={{ mt: 1 }}>
      {status === 'waiting' && chip(<HourglassOutlineIcon sx={{ fontSize: 14 }} />, t('msg_cmd_status_waiting'))}
      {status === 'cancelled' && chip(<RemoveCircleOutlineIcon sx={{ fontSize: 14 }} />, t('msg_cmd_status_cancelled'))}
      {status === 'paid' && <ButtonBase onClick={() => r.paid && onOpenPayment(r.paid.message)} sx={{ borderRadius: 1, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
        {chip(<CheckmarkCircleIcon sx={{ fontSize: 14 }} />, t('msg_cmd_status_paid'), 'success')}
      </ButtonBase>}
      <Box sx={{ flex: 1 }} />
      {status === 'waiting' && r.to === me && !m.own && <Button size="small" variant="contained" onClick={() => onPay(m)} sx={{ borderRadius: 999, px: 2 }}>{t('msg_cmd_request_pay', { name: nameOf(m.person), amount })}</Button>}
    </Stack>
  </Box>
}
