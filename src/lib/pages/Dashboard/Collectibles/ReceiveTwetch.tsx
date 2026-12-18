import { useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material'
import type { WalletInterface } from '@bsv/sdk'
import { useTranslation } from 'react-i18next'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { toast, toastCopied } from '../../../utils/toast'
import { locateTwetch } from './twetchLookup'
import { marketToken } from './twetch'
import { importTwetch, twetchAddress } from './collectiblesWallet'

export default function ReceiveTwetch({ wallet, originator, reload }: {
  wallet: WalletInterface; originator: string; reload: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [address, setAddress] = useState('')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const token = marketToken(link)
  const [title, setTitle] = useState('')
  useEffect(() => { setAddress(''); setError('') }, [wallet, originator, open])

  const copy = async () => {
    try { await navigator.clipboard.writeText(address); toastCopied(true, t) } catch { toastCopied(false, t) }
  }
  const receive = async () => {
    if (!token || busy) return
    setBusy(true)
    setError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      if (!address) {
        const found = await locateTwetch(token)
        setTitle(found.token.title)
        setAddress(await twetchAddress(wallet, originator))
        return
      }
      if (!await importTwetch(wallet, originator, token)) { setError(t('collect_twetch_owner')); return }
      setLink('')
      setOpen(false)
      toast.success(t('collect_received', { count: 1 }))
      await reload()
    } catch { setError(t('collect_twetch_failed')) } finally { release?.(); setBusy(false) }
  }
  return <>
    <Button variant="outlined" onClick={() => setOpen(true)}>{t('collect_twetch_receive')}</Button>
    <Dialog open={open} fullWidth maxWidth="xs" onClose={() => !busy && setOpen(false)} aria-labelledby="receive-twetch-title">
      <DialogTitle id="receive-twetch-title">{t('collect_twetch_receive')}</DialogTitle>
      <DialogContent>
        <Stack gap={2}>
          <Typography variant="body2">{t('collect_twetch_help')}</Typography>
          <TextField label={t('collect_twetch_link')} placeholder="https://twetch.com/market/…?token=1469"
            value={link} onChange={event => { setAddress(''); setLink(event.target.value); setError('') }}
            disabled={busy} error={!!link && !token} inputProps={{ dir: 'ltr' }} />
          {address && <>
            <Typography variant="subtitle2" dir="auto" sx={{ overflowWrap: 'anywhere' }}>{title}</Typography>
            <Button variant="outlined" onClick={copy} aria-label={t('collect_copy_value', { label: address })}
              sx={{ textTransform: 'none', fontFamily: 'monospace', overflowWrap: 'anywhere' }}><bdi>{address}</bdi></Button>
          </>}
          {error && <Alert severity="warning">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setOpen(false)}>{t('msgbox_cancel')}</Button>
        <Button variant="contained" disabled={busy || !token} onClick={receive}>{busy ? '…' : address ? t('collect_twetch_add') : t('collect_continue')}</Button>
      </DialogActions>
    </Dialog>
  </>
}
