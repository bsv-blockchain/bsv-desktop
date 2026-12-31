import React, { useRef, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { receiptHost, type OutgoingPayment } from './messageBoxPayments'
import { tonal } from './groupStyles'

const short = (value: string) => typeof value === 'string' ? `${value.slice(0, 9)}…${value.slice(-6)}` : '—'

/** No payment form here. A recipient can ask for the original receipt without a second debit. */
export default function ReceiptRecovery({ rows, chain, disabled, share }: {
  rows: OutgoingPayment[]
  chain: string
  disabled: boolean
  share: (original: OutgoingPayment, link: string) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<OutgoingPayment | null>(null)
  const [query, setQuery] = useState('')
  const [link, setLink] = useState('')
  const [result, setResult] = useState<'sending' | 'shared' | 'failed' | null>(null)
  const running = useRef(false)
  if (rows.length === 0) return null
  const matches = open && !selected ? rows.filter(row => row.txid.includes(query.toLowerCase().trim())).reverse() : []
  let host = ''
  if (selected && link.trim()) {
    try { host = receiptHost(selected, link, chain) } catch { /* Show one correction below the field. */ }
  }
  const select = (payment: OutgoingPayment | null) => {
    if (running.current) return
    setSelected(payment); setLink(''); setResult(null)
  }
  const close = () => { if (!running.current) { setOpen(false); select(null); setQuery('') } }
  const submit = async () => {
    if (!selected || !host || disabled || running.current || result === 'shared') return
    running.current = true
    setResult('sending')
    try { await share(selected, link); setResult('shared') }
    catch { setResult('failed') }
    finally { running.current = false }
  }

  return <>
    <Button sx={tonal} disabled={disabled} onClick={() => setOpen(true)}>{t('pay_receipts')}</Button>
    <Dialog open={open} fullWidth maxWidth="xs" aria-labelledby="receipt-title" onClose={close}
      PaperProps={{ sx: { m: { xs: 1.5, sm: 4 }, width: '100%', maxHeight: 'calc(100% - 24px)' } }}>
      <DialogTitle id="receipt-title" sx={{ overflowWrap: 'anywhere' }}>{t(selected ? 'pay_share_receipt' : 'pay_receipts')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1, overflowWrap: 'anywhere' }}>
          {!selected ? <>
            <TextField autoFocus fullWidth label={t('action_transaction_id')} value={query} onChange={event => setQuery(event.target.value)} autoComplete="off" spellCheck={false} />
            {!matches.length && <Typography role="status">{t('palx_no_results')}</Typography>}
            {matches.map(row => <Button key={row.txid} onClick={() => select(row)} sx={[tonal, { display: 'block', textAlign: 'start', p: 1.5 }]}>
              <Box component="span" sx={{ display: 'block' }}><AmountDisplay>{row.amount}</AmountDisplay> · <bdi>{short(row.recipient)}</bdi></Box>
              <Typography component="span" color="text.secondary" variant="body2">{new Date(row.createdAt).toLocaleString(i18n.language)} · <bdi>{short(row.txid)}</bdi></Typography>
            </Button>)}
          </> : <>
            <Typography variant="h6" component="p"><AmountDisplay>{selected.amount}</AmountDisplay> · <bdi>{short(selected.recipient)}</bdi></Typography>
            <Box>
              <Typography variant="body2" color="text.secondary">{t('action_transaction_id')}</Typography>
              <Typography variant="body2" dir="ltr" sx={{ fontFamily: 'monospace', userSelect: 'text' }}>{selected.txid}</Typography>
            </Box>
            {result === 'shared' ? <Alert role="status" severity="info">{t('pay_receipt_shared')}</Alert> : <>
              <Typography variant="body2">{t('pay_share_help')}</Typography>
              <Box>
                <Typography component="label" variant="body2" htmlFor="receipt-link" sx={{ display: 'block', mb: 1 }}>{t('pay_their_link')}</Typography>
                <TextField autoFocus fullWidth id="receipt-link" autoComplete="off" spellCheck={false} inputProps={{ dir: 'ltr' }}
                  value={link} disabled={result === 'sending'} onChange={event => { setLink(event.target.value); setResult(null) }}
                  error={!!link.trim() && !host} helperText={link.trim() && !host ? t('pay_inbox_mismatch') : undefined} />
              </Box>
              {host && <Typography variant="body2" role="status">{t('paystep_line_where')} · <bdi>{host}</bdi></Typography>}
              {result === 'failed' && <Alert severity="warning">{t('pay_inbox_invalid')}</Alert>}
              <Button variant="contained" disabled={!host || disabled || result === 'sending'} onClick={submit}>
                {t(result === 'sending' ? 'payy_sending' : 'pay_share_receipt')}
              </Button>
            </>}
          </>}
          <Button autoFocus={result === 'shared'} disabled={result === 'sending'} onClick={selected && result !== 'shared' ? () => select(null) : close}>
            {t(!selected ? 'msgbox_cancel' : result === 'shared' ? 'paystep_done' : 'sheet_back')}
          </Button>
        </Stack>
      </DialogContent>
    </Dialog>
  </>
}
