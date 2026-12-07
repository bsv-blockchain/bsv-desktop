import { useContext, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography, alpha } from '@mui/material'
import { CheckmarkCircleIcon, CloseCircleIcon, KeyOutlineIcon, PeopleOutlineIcon } from './icons'
import { RemoveWalletArt } from './art/RemoveWalletArt'
import { getWalletBackupTime } from '../services/walletCheck/backupMarker'
import { WalletContext } from '../WalletContext'
import { getWalletService } from '../hooks/useWalletService'
import { keptDirectPaymentsOnDevice } from '../pages/Dashboard/Payments/directPayments'
import { keptPaymentsRemovalNote } from '../pages/Dashboard/Payments/directReceipts'
import { plainWalletError } from '../utils/walletErrors'

const CONFIRM_WORD = 'remove'
const NONE_KEPT = { count: 0, total: 0, unreadable: 0 }

/**
 * Remove the open wallet from this device so another can be created or imported.
 * Funds stay on chain; only the user's backup can bring this wallet back.
 */
export default function RemoveWalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeProfile, loginType, managers } = useContext(WalletContext)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** Received direct payments not in a wallet yet: this one's, and other wallets'. All stay on this device (Ruling 36). */
  const [kept, setKept] = useState(() => ({ open: NONE_KEPT, others: NONE_KEPT }))
  const identity = activeProfile?.identityKey || ''
  const modern = loginType === 'mnemonic'
  const keptNote = keptPaymentsRemovalNote(kept, modern)
  let profileCount = 1
  try { profileCount = managers.walletManager?.listProfiles?.()?.length || 1 } catch { }

  useEffect(() => {
    if (open) { setTyped(''); setError(''); setKept(keptDirectPaymentsOnDevice(identity)) }
  }, [open, identity])

  const remove = async () => {
    if (typed.trim().toLowerCase() !== CONFIRM_WORD || busy) return
    setBusy(true)
    setError('')
    try {
      await getWalletService().removeWalletFromDevice()
      // Start clean on the welcome screen; the vault asks to unlock first.
      window.location.hash = '#/'
      window.location.reload()
    } catch (e: any) {
      setError(plainWalletError(e.message || '') || "Couldn't remove the wallet. Try again.")
      setBusy(false)
    }
  }

  const backedUp = !!activeProfile?.id?.length && !!getWalletBackupTime(activeProfile.id)
  const can = typed.trim().toLowerCase() === CONFIRM_WORD && !busy
  const line = (icon: JSX.Element, text: string) => <Stack component="li" direction="row" gap={1.5} alignItems="flex-start">
    <Box aria-hidden="true" sx={{ mt: '1px', display: 'flex', flexShrink: 0 }}>{icon}</Box>
    <Typography variant="body2" noWrap>{text}</Typography>
  </Stack>

  // A centred alert, not a sheet: a short, blocking, destructive decision (as macOS asks them).
  return <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="remove-wallet-title" aria-describedby="remove-wallet-description"
    PaperProps={{ sx: { borderRadius: 6, p: 1 } }}>
    <DialogContent sx={{ pt: 3 }}>
      <Stack alignItems="center" sx={{ textAlign: 'center', mb: 2.5 }}>
        {/* The key leaves this computer; the funds stay on the chain. */}
        <Box sx={{ mb: 1.5 }}><RemoveWalletArt /></Box>
        <Typography id="remove-wallet-title" variant="h4" component="h2" sx={{ textWrap: 'balance' }}>Remove this wallet from this computer?</Typography>
      </Stack>

      {/* What happens, in three lines: what goes, what stays, and the one way back. */}
      <Stack id="remove-wallet-description" component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0, mb: 2.5 }}>
        {line(<CloseCircleIcon sx={{ fontSize: 18, color: theme => theme.tokens.error }} />, 'Keys are deleted from this computer')}
        {line(<CheckmarkCircleIcon sx={{ fontSize: 18, color: theme => theme.tokens.success }} />, 'Funds stay safe on the blockchain')}
        {line(<KeyOutlineIcon sx={{ fontSize: 18, color: 'text.secondary' }} />, modern ? 'Only your recovery phrase brings it back' : 'Only your recovery material brings it back')}
        {profileCount > 1 && line(<PeopleOutlineIcon sx={{ fontSize: 18, color: 'text.secondary' }} />, `All ${profileCount} profiles are removed too`)}
      </Stack>

      {/* Not backed up (that we know of): the safer step first, prominently. */}
      {!backedUp
        ? <Alert severity="warning" sx={{ mb: 2 }}
            action={<Button component={RouterLink} to="/dashboard/settings/backup" onClick={onClose} disabled={busy} size="small" variant="contained" sx={{ borderRadius: 999, whiteSpace: 'nowrap' }}>Back up</Button>}>
            You haven’t backed up this wallet on this computer.
          </Alert>
        : <Button component={RouterLink} to="/dashboard/settings/backup" onClick={onClose} disabled={busy} size="small" sx={{ mb: 1.5, ml: -1, color: 'text.secondary' }}>Check your backup first</Button>}
      {/* Payments received but not in a wallet yet: money, so a note box, not small print. */}
      {keptNote && <Alert severity="info" sx={{ mb: 2 }}>{keptNote}</Alert>}

      <TextField fullWidth size="small" hiddenLabel placeholder={`Type “${CONFIRM_WORD}” to confirm`} inputProps={{ 'aria-label': `Type “${CONFIRM_WORD}” to confirm` }} value={typed} onChange={event => setTyped(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') void remove() }} disabled={busy} autoComplete="off" />
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    </DialogContent>
    {/* Equal buttons: Cancel, then the removal in red. */}
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      <Button size="large" onClick={onClose} disabled={busy} sx={{ flex: 1, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}>Cancel</Button>
      <Button size="large" color="error" variant="contained" onClick={() => void remove()} disabled={!can} sx={{ flex: 1 }}>{busy ? 'Removing…' : 'Remove wallet'}</Button>
    </DialogActions>
  </Dialog>
}
