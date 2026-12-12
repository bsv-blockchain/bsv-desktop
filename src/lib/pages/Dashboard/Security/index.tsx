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
import { ArrowBackIcon, DownloadOutlineIcon, EyeOffOutlineIcon, EyeOutlineIcon, MedkitOutlineIcon, ShieldCheckmarkOutlineIcon } from '../../../components/icons'
import { useEmergencyKit, type KitRequest } from '../../../components/EmergencyKit/useEmergencyKit'
import { useReauth } from '../../../components/ReauthSheet'
import { parseBackupTime } from '../Settings/settingsHub'
import BackupCheck from './BackupCheck'
import HistoryBackup from './HistoryBackup'
import { requestedCheck } from './backupCheckModel'
import { useFocusTarget } from '../Settings/useFocusTarget'
import LocalDataBackupCard from '../../../components/localData/LocalDataBackupCard'
import { holdContentProtection } from '../../../utils/contentProtection'

export default function Security() {
  const { t } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const { loginType, activeProfile, managers } = useContext(WalletContext)
  const [revealed, setRevealed] = useState(false)
  // The phrase or key on screen: out of screenshots and screen sharing until it's hidden again.
  useEffect(() => revealed ? holdContentProtection() : undefined, [revealed])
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
  // ?check=phrase (from Settings' security checkup) opens the check straight away.
  const [initialCheck] = useState(() => requestedCheck(location.search))
  // ?focus=backup-reveal (from Settings search): land on that control.
  useFocusTarget()

  // The emergency kit names the wallet the phrase first made (profile 0), whichever profile is open.
  const walletName = useMemo(() => {
    let name = ''
    if (modern) {
      try { name = managers.walletManager?.listProfiles?.().find((profile: any) => profile.identityKey === identityKey)?.name || '' } catch { /* the open profile's name */ }
    }
    return name || (activeProfile?.identityKey === identityKey ? activeProfile?.name : '') || t('home_my_wallet')
  }, [modern, managers.walletManager, identityKey, activeProfile?.identityKey, activeProfile?.name, t])
  const kit = useEmergencyKit({ walletName, identityKey })
  // Showing the phrase or key, making shares and printing the kit ask for this computer's password
  // (or Touch ID) first, then not again for five minutes (services/reauth.ts).
  const reauth = useReauth()
  const printKit = (request: KitRequest) => reauth.run(request.kind === 'phrase' ? t('sec_print_kit') : t('sec_print_share_kit', { n: request.index + 1 }), async () => {
    setError('')
    try {
      await kit.print(request)
      if (request.kind === 'phrase') noteBackup()
    } catch { setError(t('sec_print_failed')) }
  })

  const copyFailed = () => setError(t('sec2_copy_failed'))
  const makeShares = () => {
    setError('')
    try {
      if (!modern) throw new Error(t('sec2_shares_unavailable'))
      verifyMnemonicWallet(mnemonic, keyHex, identityKey)
      setShares(generateEntropyShares(mnemonic))
      setRevealed(true)
      noteBackup()
      setCelebration(t('security_celebrate_shares'))
    } catch (e: any) { setError(e.message) }
  }
  const createShares = () => reauth.run(t('greeter_create_shares'), makeShares)
  const reveal = () => reauth.run(mnemonic ? t('sec2_show_phrase') : t('sec2_show_key'), () => setRevealed(true))
  const savePhrase = async () => {
    const data = modern
      ? t('greeter_phrase_file_contents', { phrase: mnemonic || keyHex, identity: identityKey })
      : t('sec2_key_file_contents', { key: mnemonic || keyHex, identity: identityKey })
    // The save dialog and its toast say what happened; cancelling needs no message.
    if (await exportFile({ data, filename: `${t('greeter_phrase_file_name')}.txt`, type: 'text/plain' })) { noteBackup(); setCelebration(t('security_celebrate_saved')) }
  }
  const saveShare = async (share: string, index: number) => {
    const data = t('greeter_share_file_contents', { n: index + 1, share, identity: identityKey })
    await exportFile({ data, filename: `${t('greeter_share_file_name', { n: index + 1 })}.txt`, type: 'text/plain' })
  }

  return <Box sx={{ maxWidth: 880 }}>
    <Button component={RouterLink} to="/dashboard/wallet-settings" size="small" startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={{ color: 'text.secondary', marginInlineStart: -1, mb: 2, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } }}>{t('wallet_settings_back')}</Button>
    <Typography variant="h1" sx={{ mb: 1 }}>{t('greeter_backup_title')}</Typography>
    <Typography color="text.secondary" sx={{ mb: 4, maxWidth: '68ch', textWrap: 'balance' }}>{t('sec2_intro')}</Typography>
    {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}
    <Box role="status">{celebration && <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 3, p: 2.5, bgcolor: 'background.paper', borderRadius: 4 }}><Celebration size={48} /><Typography variant="subtitle1">{celebration}</Typography></Stack>}</Box>
    {modern || direct ? <Stack spacing={3}>
      {!modern && <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>{t('sec2_earlier_scheme')}</Alert>}
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}><ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ color: 'info.main' }} /><Typography id="backup-phrase-heading" variant="h4" component="h2">{mnemonic ? t('sec2_phrase_title') : t('sec2_key_title')}</Typography>{mnemonic && <Chip size="small" label={t('sec2_word_count', { count: wordCount })} />}</Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>{t('sec2_private_hint')}</Typography>
        {revealed ? <>
          {mnemonic ? <RecoveryPhrase phrase={mnemonic} /> : keyHex ? <Box sx={{ p: 2, bgcolor: 'action.hover', fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', borderRadius: 2 }}>{keyHex}</Box> : <Alert severity="error">{t('sec2_missing_material')}</Alert>}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 2 }}>
            <CopyTextButton value={mnemonic || keyHex} onCopied={noteBackup} onFailed={copyFailed} disabled={!mnemonic && !keyHex}>{mnemonic ? t('sec2_copy_phrase') : t('sec2_copy_key')}</CopyTextButton>
            <Button startIcon={<DownloadOutlineIcon />} onClick={savePhrase} disabled={!mnemonic && !keyHex}>{t('sec2_save_file')}</Button>
            {mnemonic && <Button startIcon={<MedkitOutlineIcon />} onClick={() => void printKit({ kind: 'phrase', phrase: mnemonic })} disabled={kit.printing} aria-describedby="emergency-kit-hint">{kit.printing ? t('sec_printing') : t('sec_print_kit')}</Button>}
            <Button startIcon={<EyeOffOutlineIcon />} onClick={() => { setRevealed(false); setShares([]) }}>{t('sec2_hide')}</Button>
          </Stack>
          {mnemonic && <Typography id="emergency-kit-hint" variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5, maxWidth: '68ch' }}>{t('sec_print_kit_hint')}</Typography>}
        </> : <Button id="backup-reveal" startIcon={<EyeOutlineIcon />} variant="outlined" onClick={() => void reveal()} disabled={!mnemonic && !keyHex}>{mnemonic ? t('sec2_show_phrase') : t('sec2_show_key')}</Button>}
      </Paper>
      {modern && <BackupCheck phrase={mnemonic} sharesAvailable={wordCount === 12} backedUpAt={backedUpAt} initialMethod={initialCheck}
        onPassed={noteBackup} />}
      {modern && <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
        <Typography id="backup-shares-heading" variant="h4" component="h2" sx={{ mb: 1 }}>{t('greeter_backup_shares')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>{t('sec2_shares_body')}</Typography>
        {wordCount !== 12 ? <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>{t('sec2_shares_twelve_only', { count: wordCount })}</Alert> : shares.length === 0 ? <Button id="backup-create-shares" variant="contained" onClick={() => void createShares()}>{t('greeter_create_shares')}</Button> : <>
          <Alert severity="warning" sx={{ mb: 3, "& .MuiAlert-message": { textWrap: "balance" } }}>{t('sec2_shares_warning')}</Alert>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(3, 1fr)' }, gap: 2 }}>
            {shares.map((share, index) => <Paper key={share} elevation={0} sx={{ p: 2.5, borderRadius: 3, bgcolor: 'action.hover' }}>
              <Typography variant="h5" component="h3" sx={{ mb: 1.5 }}>{t('greeter_share_n_of_3', { n: index + 1 })}</Typography>
              {/* QR codes stay dark on a white tile in both modes so they scan. */}
              <Box sx={{ p: 1.5, bgcolor: '#fff', borderRadius: 2, width: 'fit-content', mx: 'auto' }}><QRCodeSVG value={share} size={144} level="M" role="img" aria-label={t('a11y_settings_share_qr', { number: index + 1 })} /></Box>
              <Typography variant="caption" component="p" sx={{ fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', mt: 2 }}>{share}</Typography>
              <Stack spacing={0.5} sx={{ mt: 1.5 }}>
                <Button size="small" startIcon={<DownloadOutlineIcon />} onClick={() => saveShare(share, index)}>{t('sec2_save_share', { n: index + 1 })}</Button>
                <CopyTextButton size="small" value={share} onFailed={copyFailed}>{t('sec2_copy_share')}</CopyTextButton>
                <Button size="small" startIcon={<MedkitOutlineIcon />} onClick={() => void printKit({ kind: 'share', share, index, total: shares.length })} disabled={kit.printing}>{t('sec_print_share_kit', { n: index + 1 })}</Button>
              </Stack>
            </Paper>)}
          </Box>
        </>}
      </Paper>}
    </Stack> : <Stack spacing={3}>
      <Alert severity="info" sx={{ "& .MuiAlert-message": { textWrap: "balance" } }}>{t('sec2_legacy_info')}</Alert>
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}><RecoveryKey history={history} /></Paper>
      <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}><ChangePassword history={history} /></Paper>
    </Stack>}
    <Paper elevation={0} sx={{ p: 3, mt: 3, borderRadius: 4 }}>
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>{t('sec2_data_title')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>{t('sec2_data_body')}</Typography>
      <Button component={RouterLink} to="/recovery/wallet-data" variant="outlined">{t('sec2_data_export')}</Button>
    </Paper>
    {/* The encrypted history backup of the open profile (shows only where one runs). */}
    <HistoryBackup />
    {/* What the phrase doesn't bring back: address contacts, notes, apps and preferences on this computer. */}
    <Box sx={{ mt: 3 }}><LocalDataBackupCard /></Box>
    {reauth.sheet}
  </Box>
}
