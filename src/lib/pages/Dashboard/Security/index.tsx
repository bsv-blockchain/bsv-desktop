import { useContext, useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Chip, Paper, Stack, Typography } from '@mui/material'

import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { Link as RouterLink, useHistory, useLocation } from 'react-router-dom'
import { PrivateKey, Utils } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import * as secrets from '../../../services/secrets'
import { verifyMnemonicWallet, generateEntropyShares } from '../../../utils/mnemonicRecovery'
import { useExportDataToFile } from '../../../utils/exportDataToFile'
import RecoveryPhrase from '../../../components/RecoveryPhrase'
import ChangePassword from '../Settings/Password'
import RecoveryKey from '../Settings/RecoveryKey'
import { getWalletBackupTime, markWalletBackedUp, WALLET_BACKED_UP_EVENT } from '../../../services/walletCheck/backupMarker'
import Celebration from '../../../components/Celebration'
import CopyTextButton from '../CopyTextButton'
import { DownloadOutlineIcon, EyeOffOutlineIcon, EyeOutlineIcon, MedkitOutlineIcon, ShieldCheckmarkOutlineIcon } from '../../../components/icons'
import { useEmergencyKit, type KitRequest } from '../../../components/EmergencyKit/useEmergencyKit'
import { parseBackupTime } from '../Settings/settingsHub'
import BackupCheck from './BackupCheck'
import { requestedCheck } from './backupCheckModel'

export default function Security() {
  const { t } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const { loginType, activeProfile, managers } = useContext(WalletContext)
  const [revealed, setRevealed] = useState(false)
  const [shares, setShares] = useState<string[]>([])
  const [error, setError] = useState('')
  /** The one quiet moment when a backup is made: a recovery file saved, or a set of shares created. */
  const [celebration, setCelebration] = useState('')
  const exportFile = useExportDataToFile()
  const modern = loginType === 'mnemonic'
  const direct = loginType === 'direct-key'
  // Read only: viewing a backup must never rewrite keys or change the wallet identity.
  const mnemonic = secrets.getMnemonic()?.trim() || ''
  const keyHex = secrets.getKeyHex()?.trim() || ''
  // The saved key is the phrase's first profile, whichever profile is open now.
  const identityKey = (keyHex ? new PrivateKey(Utils.toArray(keyHex, 'hex')).toPublicKey().toString() : '') || activeProfile?.identityKey || ''
  const profilesNote = modern ? '\n\nThis phrase also restores every wallet profile created from it. On a new device, add profiles in the same order to bring them back.' : ''
  const wordCount = mnemonic ? mnemonic.split(/\s+/).length : 0
  // One phrase backs up every profile derived from it.
  const noteBackup = () => {
    let ids: number[][] = activeProfile?.id?.length ? [activeProfile.id] : []
    if (modern) {
      try { ids = managers.walletManager?.listProfiles?.().map((profile: any) => profile.id) || ids } catch { }
    }
    ids.forEach(id => markWalletBackedUp(id))
  }
  // When this wallet was last backed up (saved, copied, split, printed or checked): read again whenever one is recorded.
  const [backedUpAt, setBackedUpAt] = useState(() => parseBackupTime(activeProfile?.id?.length ? getWalletBackupTime(activeProfile.id) : null))
  useEffect(() => {
    const read = () => setBackedUpAt(parseBackupTime(activeProfile?.id?.length ? getWalletBackupTime(activeProfile.id) : null))
    read()
    window.addEventListener(WALLET_BACKED_UP_EVENT, read)
    return () => window.removeEventListener(WALLET_BACKED_UP_EVENT, read)
  }, [activeProfile?.id])
  // ?check=phrase (from Settings' security check-up) opens the check straight away.
  const [initialCheck] = useState(() => requestedCheck(location.search))

  // The emergency kit names the wallet the phrase first made (profile 0), whichever profile is open.
  const walletName = useMemo(() => {
    let name = ''
    if (modern) {
      try { name = managers.walletManager?.listProfiles?.().find((profile: any) => profile.identityKey === identityKey)?.name || '' } catch { /* the open profile's name */ }
    }
    return name || (activeProfile?.identityKey === identityKey ? activeProfile?.name : '') || t('home_my_wallet')
  }, [modern, managers.walletManager, identityKey, activeProfile?.identityKey, activeProfile?.name, t])
  const kit = useEmergencyKit({ walletName, identityKey })
  const printKit = async (request: KitRequest) => {
    setError('')
    try {
      await kit.print(request)
      if (request.kind === 'phrase') noteBackup()
    } catch { setError(t('sec_print_failed')) }
  }

  const copyFailed = () => setError('Couldn\'t copy to the clipboard. You can save the backup to a file instead.')
  const createShares = () => {
    setError('')
    try {
      if (!modern) throw new Error('This wallet uses an earlier key scheme, so backup shares are not available. Keep its original recovery material.')
      verifyMnemonicWallet(mnemonic, keyHex, identityKey)
      setShares(generateEntropyShares(mnemonic))
      setRevealed(true)
      noteBackup()
      setCelebration(t('security_celebrate_shares'))
    } catch (e: any) { setError(e.message) }
  }
  const savePhrase = async () => {
    const data = `${modern ? 'BSV Wallet recovery phrase' : 'BSV Desktop original recovery material'}\n\n${mnemonic || keyHex}\n\nWallet identity: ${identityKey}${profilesNote}\n\nKeep this file private. Anyone with this recovery material can spend your funds.`
    // The save dialog and its toast say what happened; cancelling needs no message.
    if (await exportFile({ data, filename: 'BSV Wallet recovery phrase.txt', type: 'text/plain' })) { noteBackup(); setCelebration(t('security_celebrate_saved')) }
  }
  const saveShare = async (share: string, index: number) => {
    const data = `BSV Wallet backup share ${index + 1} of 3\n\n${share}\n\nWallet identity: ${identityKey}\n\nAny two different shares from this set recover your twelve-word phrase and wallet. Store each share in a separate secure location.\nRestore in BSV Wallet: Import existing wallet > Backup shares.`
    await exportFile({ data, filename: `BSV Wallet backup share ${index + 1}.txt`, type: 'text/plain' })
  }

  return <Box sx={{ maxWidth: 900, mx: 'auto', p: { xs: 2.5, md: 4 } }}>
    <Button component={RouterLink} to="/dashboard/wallet-settings" sx={{ mb: 2 }}><span aria-hidden="true">←&nbsp;</span>{t('wallet_settings_back')}</Button>
    <Typography variant="h1" sx={{ mb: 1 }}>Back up your wallet</Typography>
    <Typography color="text.secondary" sx={{ mb: 4, maxWidth: '68ch', textWrap: 'balance' }}>Your recovery phrase restores your wallet on a new device. Backup shares are another way to keep that phrase safe.</Typography>
    {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}
    <Box role="status">{celebration && <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3, p: 2.5, bgcolor: 'background.paper', borderRadius: 4 }}><Celebration size={48} /><Typography variant="subtitle1">{celebration}</Typography></Stack>}</Box>
    {modern || direct ? <Stack spacing={3}>
      {!modern && <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>This wallet uses an earlier key scheme. Keep using its original backup. A new recovery phrase wallet would have a different identity.</Alert>}
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}><ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ color: 'info.main' }} /><Typography variant="h4" component="h2">{mnemonic ? 'Recovery phrase' : 'Original private key'}</Typography>{mnemonic && <Chip size="small" label={`${wordCount} words`} />}</Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>Keep your recovery material private and offline. Anyone who has it can access your wallet.</Typography>
        {revealed ? <>
          {mnemonic ? <RecoveryPhrase phrase={mnemonic} /> : keyHex ? <Box sx={{ p: 2, bgcolor: 'action.hover', fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', borderRadius: 2 }}>{keyHex}</Box> : <Alert severity="error">Couldn't find recovery material for this wallet. Export a wallet data file before you change devices.</Alert>}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}>
            <CopyTextButton value={mnemonic || keyHex} onCopied={noteBackup} onFailed={copyFailed} disabled={!mnemonic && !keyHex}>{mnemonic ? 'Copy recovery phrase' : 'Copy private key'}</CopyTextButton>
            <Button startIcon={<DownloadOutlineIcon />} onClick={savePhrase} disabled={!mnemonic && !keyHex}>Save recovery file</Button>
            {mnemonic && <Button startIcon={<MedkitOutlineIcon />} onClick={() => void printKit({ kind: 'phrase', phrase: mnemonic })} disabled={kit.printing} aria-describedby="emergency-kit-hint">{kit.printing ? t('sec_printing') : t('sec_print_kit')}</Button>}
            <Button startIcon={<EyeOffOutlineIcon />} onClick={() => { setRevealed(false); setShares([]) }}>Hide</Button>
          </Stack>
          {mnemonic && <Typography id="emergency-kit-hint" variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, maxWidth: '68ch' }}>{t('sec_print_kit_hint')}</Typography>}
        </> : <Button startIcon={<EyeOutlineIcon />} variant="outlined" onClick={() => setRevealed(true)} disabled={!mnemonic && !keyHex}>{mnemonic ? 'Show recovery phrase' : 'Show private key'}</Button>}
      </Paper>
      {modern && <BackupCheck phrase={mnemonic} sharesAvailable={wordCount === 12} backedUpAt={backedUpAt} initialMethod={initialCheck}
        onPassed={noteBackup} />}
      {modern && <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>Backup shares</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>Create three shares and keep each one in a different place. Any two of them restore your recovery phrase, so losing one is okay. The shares also work in BSV Wallet.</Typography>
        {wordCount !== 12 ? <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>Backup shares support twelve-word phrases. Keep your {wordCount}-word phrase as your backup.</Alert> : shares.length === 0 ? <Button variant="contained" onClick={createShares}>Create backup shares</Button> : <>
          <Alert severity="warning" sx={{ mb: 3, "& .MuiAlert-message": { textWrap: "balance" } }}>Store each share separately. Anyone with two shares has full access to your wallet. Creating a new set does not cancel an older set.</Alert>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, 1fr)' }, gap: 2 }}>
            {shares.map((share, index) => <Paper key={share} elevation={0} sx={{ p: 2.5, borderRadius: 3, bgcolor: 'action.hover' }}>
              <Typography variant="h5" component="h3" sx={{ mb: 1.5 }}>Share {index + 1} of 3</Typography>
              {/* QR codes stay dark on a white tile in both modes so they scan. */}
              <Box sx={{ p: 1.5, bgcolor: '#fff', borderRadius: 2, width: 'fit-content', mx: 'auto' }}><QRCodeSVG value={share} size={144} level="M" role="img" aria-label={t('a11y_settings_share_qr', { number: index + 1 })} /></Box>
              <Typography variant="caption" component="p" sx={{ fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', mt: 2 }}>{share}</Typography>
              <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                <Button size="small" startIcon={<DownloadOutlineIcon />} onClick={() => saveShare(share, index)}>Save share {index + 1}</Button>
                <CopyTextButton size="small" value={share} onFailed={copyFailed}>Copy share</CopyTextButton>
                <Button size="small" startIcon={<MedkitOutlineIcon />} onClick={() => void printKit({ kind: 'share', share, index, total: shares.length })} disabled={kit.printing}>{t('sec_print_share_kit', { n: index + 1 })}</Button>
              </Stack>
            </Paper>)}
          </Box>
        </>}
      </Paper>}
    </Stack> : <Stack spacing={3}>
      <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>This saved wallet uses an earlier account and password recovery method. Keep its original recovery key and password. New wallets use a single recovery phrase.</Alert>
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}><RecoveryKey history={history} /></Paper>
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}><ChangePassword history={history} /></Paper>
    </Stack>}
    <Paper elevation={0} sx={{ p: 3, mt: 3, borderRadius: 4 }}>
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>Back up your wallet data</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>Your recovery phrase restores your keys. A wallet data file also keeps your transaction history and local wallet records.</Typography>
      <Button component={RouterLink} to="/recovery/wallet-data" variant="outlined">Export wallet data</Button>
    </Paper>
  </Box>
}
