/**
 * Asking first, for what can't be undone or reaches everyone: leaving a chat, channel or
 * workspace, archiving a channel, deleting a message. A centred dialog (as the app's other short
 * blocking decisions), with Cancel focused and the action in the error colour.
 */
import { useEffect, useState } from 'react'
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../utils/toast'
import { friendlyError } from './errors'

export default function ConfirmDialog ({ open, onClose, onConfirm, title, body, action, safe = false }: { open: boolean; onClose: () => void; onConfirm: () => Promise<void>; title: string; body: string; action: string; /** the action isn't destructive (it's not red) */ safe?: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  // Kept while the dialog fades out, so its words don't change as it goes.
  const [shown, setShown] = useState({ title, body, action, safe })
  useEffect(() => { if (open) setShown({ title, body, action, safe }) }, [open, title, body, action, safe])
  const confirm = async () => {
    setBusy(true)
    try { await onConfirm() } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  return <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="msg-confirm-title" aria-describedby="msg-confirm-body">
    <DialogTitle id="msg-confirm-title">{shown.title}</DialogTitle>
    <DialogContent><DialogContentText id="msg-confirm-body">{shown.body}</DialogContentText></DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
      <Button autoFocus disabled={busy} onClick={onClose} sx={{ borderRadius: '14px', minHeight: 40, bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button color={shown.safe ? 'primary' : 'error'} variant="contained" disabled={busy} onClick={() => void confirm()} sx={{ borderRadius: '14px', minHeight: 40 }}>{shown.action}</Button>
    </DialogActions>
  </Dialog>
}
