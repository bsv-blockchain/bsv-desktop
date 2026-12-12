/**
 * "Encrypted history backup" on Wallet settings › Back up your wallet: the switch, the status
 * line and the erase action for the open profile's backup log (services/backupCache).
 *
 * The status reads this install's own push record, so it answers offline too. It never says
 * the phrase can be skipped: the log is useless without the phrase.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Paper, Stack, Switch, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../../WalletContext'
import { getWalletService } from '../../../hooks/useWalletService'
import { BACKUP_STATUS_EVENT, type WalletBackupInfo } from '../../../services/backupCache/walletBackup'
import { toast } from '../../../utils/toast'

export default function HistoryBackup() {
  const { t } = useTranslation()
  // The wallet service holds the backup of the profile that is open; these change when it does.
  const { appWalletReady, activeProfile } = useContext(WalletContext)
  const backup = appWalletReady ? getWalletService().backup : undefined
  const [info, setInfo] = useState<WalletBackupInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmErase, setConfirmErase] = useState(false)

  const refresh = useCallback(async () => {
    try { setInfo(backup ? await backup.info() : null) } catch { setInfo(null) }
  }, [backup])

  useEffect(() => {
    void refresh()
    window.addEventListener(BACKUP_STATUS_EVENT, refresh)
    const timer = setInterval(() => { void refresh() }, 30_000)
    return () => { window.removeEventListener(BACKUP_STATUS_EVENT, refresh); clearInterval(timer) }
  }, [refresh, activeProfile?.id])

  if (!backup || !info) return null

  const status = !info.enabled ? t('bkc_status_off')
    : info.state === 'pushing' ? t('bkc_status_pushing')
    : info.state === 'full' ? t('bkc_status_full')
    : info.state === 'error' ? t('bkc_status_error', { reason: info.error ?? '' })
    : info.lastUploadAt ? t('bkc_status_ok', { when: new Date(info.lastUploadAt).toLocaleString() })
    : info.uploaded ? t('bkc_status_ok_unknown')
    : t('bkc_status_waiting')

  const toggle = async (enabled: boolean) => {
    setBusy(true)
    try { await backup.setEnabled(enabled) } finally { setBusy(false); void refresh() }
  }
  const backUpNow = async () => {
    setBusy(true)
    try { await backup.backUpNow() } catch { /* the status line shows the failure */ } finally { setBusy(false); void refresh() }
  }
  const erase = async () => {
    setConfirmErase(false)
    setBusy(true)
    try { await backup.erase(); toast.success(t('bkc_erase_done')) }
    catch { toast.error(t('bkc_erase_failed')) }
    finally { setBusy(false); void refresh() }
  }

  return <Paper elevation={0} sx={{ p: 3, mt: 3, borderRadius: 4 }}>
    <Typography id="history-backup-heading" variant="h4" component="h2" sx={{ mb: 1 }}>{t('bkc_title')}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>{t('bkc_body')}</Typography>
    <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 1 }}>
      <Switch id="history-backup-switch" checked={info.enabled} disabled={busy} onChange={event => void toggle(event.target.checked)} inputProps={{ 'aria-labelledby': 'history-backup-label', 'aria-describedby': 'history-backup-status' }} />
      <Typography id="history-backup-label">{t('bkc_switch')}</Typography>
    </Stack>
    <Typography id="history-backup-status" role="status" variant="body2" color="text.secondary" sx={{ mb: 2 }}>{status}</Typography>
    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
      <Button variant="outlined" disabled={busy || !info.enabled} onClick={() => void backUpNow()}>{t('bkc_now')}</Button>
      <Button variant="outlined" color="error" disabled={busy} onClick={() => setConfirmErase(true)}>{t('bkc_erase')}</Button>
    </Box>
    <Dialog open={confirmErase} onClose={() => setConfirmErase(false)} aria-labelledby="history-backup-erase-title">
      <DialogTitle id="history-backup-erase-title">{t('bkc_erase_confirm_title')}</DialogTitle>
      <DialogContent><DialogContentText>{t('bkc_erase_confirm_body')}</DialogContentText></DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmErase(false)}>{t('bkc_cancel')}</Button>
        <Button color="error" onClick={() => void erase()}>{t('bkc_erase')}</Button>
      </DialogActions>
    </Dialog>
  </Paper>
}
