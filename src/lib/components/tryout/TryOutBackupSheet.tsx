/**
 * "Keep this wallet": the onboarding's backup step for a try-out wallet, in a sheet over Home.
 * Save the recovery phrase (shown on request, copy or file) or three backup shares, then check it
 * (three words, or two shares pasted back). Done, the wallet counts as backed up (for every profile
 * the phrase restores) and stops being a try-out wallet.
 *
 * While the phrase or shares are on screen the window is kept out of screenshots, they blur when
 * the window loses focus, and a copy clears from the clipboard after a minute.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, Tab, Tabs, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { QRCodeSVG } from 'qrcode.react'
import { PrivateKey, Utils } from '@bsv/sdk'

import BottomSheet from '../BottomSheet'
import RecoveryPhrase from '../RecoveryPhrase'
import { pillTabs } from '../pillTabs'
import { CheckmarkCircleIcon, CopyOutlineIcon, DownloadOutlineIcon, EyeOutlineIcon, LayersOutlineIcon } from '../icons'
import PhraseCheck from '../../pages/Greeter/PhraseCheck'
import { makePhraseCheck, phraseCheckPassed } from '../../pages/Greeter/phraseCheckModel'
import { deriveMnemonicWallet, generateEntropyShares, normalizeRecoveryPhrase, recoverSecretFromShares } from '../../utils/mnemonicRecovery'
import { useExportDataToFile } from '../../utils/exportDataToFile'
import { markWalletBackedUp } from '../../services/walletCheck/backupMarker'
import * as secrets from '../../services/secrets'
import { toast } from '../../utils/toast'
import { WalletContext } from '../../WalletContext'
import { holdContentProtection } from '../../utils/contentProtection'

type Step = 'save' | 'check'

export default function TryOutBackupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { managers, activeProfile } = useContext(WalletContext)
  const exportFile = useExportDataToFile()
  const phrase = open ? (secrets.getMnemonic()?.trim() || '') : ''
  const [method, setMethod] = useState<'phrase' | 'shares'>('phrase')
  const [step, setStep] = useState<Step>('save')
  const [revealed, setRevealed] = useState(false)
  const [saved, setSaved] = useState(false)
  const [shares, setShares] = useState<string[]>([])
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [typedShares, setTypedShares] = useState(['', ''])
  const [away, setAway] = useState(false)
  const [error, setError] = useState('')
  const questions = useMemo(() => phrase ? makePhraseCheck(phrase) : [], [phrase])

  // A fresh start each time it opens.
  useEffect(() => {
    if (!open) return
    setMethod('phrase'); setStep('save'); setRevealed(false); setSaved(false); setShares([]); setPicks({}); setTypedShares(['', '']); setError('')
  }, [open])
  // Secrets on screen: out of screenshots, and blurred while the window is in the background.
  useEffect(() => {
    if (!open) return
    const release = holdContentProtection()
    const blur = () => setAway(true)
    const focus = () => setAway(false)
    window.addEventListener('blur', blur); window.addEventListener('focus', focus)
    return () => { release(); window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); setAway(false) }
  }, [open])

  const identity = useMemo(() => { try { return phrase ? new PrivateKey(Utils.toArray(deriveMnemonicWallet(phrase).keyHex, 'hex')).toPublicKey().toString() : '' } catch { return activeProfile?.identityKey || '' } }, [phrase, activeProfile?.identityKey])
  const copySecret = async (value: string, title: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t('tryout_backup_copied', { what: title }))
      window.setTimeout(() => { void window.electronAPI?.clearClipboardIf?.(value) }, 60_000)
    } catch { setError(t('tryout_backup_copy_failed')) }
  }
  const savePhraseFile = () => exportFile({ data: `BSV Wallet recovery phrase\n\n${phrase}\n\nWallet identity: ${identity}\n\nThis phrase also restores every wallet profile created from it. On a new device, add profiles in the same order to bring them back.\n\nKeep this file private. Anyone with this recovery phrase can spend your funds.`, filename: 'BSV Wallet recovery phrase.txt', type: 'text/plain' })
  const saveShareFile = (share: string, index: number) => exportFile({ data: `BSV Wallet backup share ${index + 1} of 3\n\n${share}\n\nWallet identity: ${identity}\n\nAny two different shares from this set recover your twelve-word phrase and wallet. Store each share in a separate secure location.\nRestore in BSV Browser or BSV Wallet: I already have a wallet > Backup shares.`, filename: `BSV Wallet backup share ${index + 1}.txt`, type: 'text/plain' })
  const makeShares = () => { setError(''); try { setShares(generateEntropyShares(phrase)); setSaved(false) } catch (problem) { setError((problem as Error).message) } }

  const shareCheck = useMemo(() => {
    if (step !== 'check' || method !== 'shares') return null
    if (typedShares.filter(share => share.trim()).length < 2) return { tone: 'hint' as const, text: t('tryout_backup_shares_hint') }
    try {
      const recovered = recoverSecretFromShares(typedShares)
      return recovered.kind === 'entropy' && normalizeRecoveryPhrase(recovered.mnemonic) === normalizeRecoveryPhrase(phrase)
        ? { tone: 'ok' as const, text: t('tryout_backup_shares_ok') } : { tone: 'bad' as const, text: t('tryout_backup_shares_other') }
    } catch (problem) { return { tone: 'bad' as const, text: (problem as Error).message } }
  }, [step, method, typedShares, phrase, t])
  const passed = method === 'phrase' ? phraseCheckPassed(questions, picks) : shareCheck?.tone === 'ok'

  const finish = () => {
    let ids: number[][] = activeProfile?.id?.length ? [activeProfile.id] : []
    try { ids = managers.walletManager?.listProfiles?.().map((profile: any) => profile.id) || ids } catch { /* the open profile at least */ }
    ids.forEach(id => markWalletBackedUp(id))
    toast.success(t('tryout_backup_done'))
    onClose()
  }

  const canContinue = method === 'phrase' ? revealed && saved : shares.length === 3 && saved
  const blurSx = { transition: 'filter 320ms ease', ...(away && { filter: 'blur(8px)', userSelect: 'none' }) }

  return <BottomSheet open={open} onClose={onClose} width="sm"
    title={step === 'check' ? (method === 'shares' ? t('tryout_backup_check_shares_title') : t('tryout_backup_check_words_title')) : t('tryout_backup_title')}
    description={step === 'check' ? (method === 'shares' ? t('tryout_backup_check_shares_body') : t('tryout_backup_check_words_body')) : t('tryout_backup_body')}
    onBack={step === 'check' ? () => setStep('save') : undefined}
    actions={step === 'save'
      ? <Button variant="contained" disabled={!canContinue} onClick={() => { setPicks({}); setTypedShares(['', '']); setStep('check') }}>{t('tryout_backup_continue')}</Button>
      : <Button variant="contained" disabled={!passed} onClick={finish}>{t('tryout_backup_finish')}</Button>}>
    {!phrase ? <Alert severity="error">{t('tryout_backup_missing')}</Alert>
      : step === 'check' ? (method === 'phrase'
        ? <PhraseCheck questions={questions} picks={picks} onPick={(position, word) => setPicks(current => ({ ...current, [position]: word }))} />
        : <Stack spacing={2}>
            {[0, 1].map(index => <TextField key={index} label={t('tryout_backup_share_n', { n: index + 1 })} value={typedShares[index]} onChange={event => setTypedShares(values => values.map((v, i) => i === index ? event.target.value : v))}
              multiline minRows={2} fullWidth autoComplete="off" autoFocus={index === 0} inputProps={{ spellCheck: false, 'aria-describedby': 'tryout-share-check' }} />)}
            <Stack id="tryout-share-check" role="status" direction="row" alignItems="center" gap={1} sx={{ typography: 'caption', color: shareCheck?.tone === 'ok' ? 'success.main' : shareCheck?.tone === 'bad' ? 'error.main' : 'text.secondary' }}>
              {shareCheck?.tone === 'ok' && <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 16 }} />}<span>{shareCheck?.text}</span>
            </Stack>
          </Stack>)
      : <Stack spacing={2.5}>
          <Tabs value={method} onChange={(_, value) => { setMethod(value); setSaved(false); setError('') }} variant="fullWidth" sx={theme => ({ ...pillTabs(theme), alignSelf: 'stretch' })}>
            <Tab label={t('tryout_backup_tab_phrase')} value="phrase" />
            <Tab label={t('tryout_backup_tab_shares')} value="shares" />
          </Tabs>
          {method === 'phrase' ? <>
            <RecoveryPhrase phrase={phrase} concealed={!revealed || away} />
            {revealed
              ? <Stack direction="row" gap={1} justifyContent="center">
                  <Button startIcon={<CopyOutlineIcon />} onClick={() => void copySecret(phrase, t('tryout_backup_tab_phrase'))}>{t('tryout_backup_copy')}</Button>
                  <Button startIcon={<DownloadOutlineIcon />} onClick={() => void savePhraseFile()}>{t('tryout_backup_save_file')}</Button>
                </Stack>
              : <Button variant="contained" startIcon={<EyeOutlineIcon />} onClick={() => setRevealed(true)} sx={{ alignSelf: 'center', borderRadius: 999, px: 2.5 }}>{t('tryout_backup_show')}</Button>}
          </> : shares.length === 0
            ? <Button variant="contained" startIcon={<LayersOutlineIcon />} onClick={makeShares} sx={{ alignSelf: 'center', borderRadius: 999, px: 2.5 }}>{t('tryout_backup_make_shares')}</Button>
            : <Stack spacing={1} sx={blurSx} aria-hidden={away || undefined}>
                {shares.map((share, index) => <Stack key={share} direction="row" gap={2} alignItems="center" sx={{ p: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
                  <Box sx={{ p: 1, bgcolor: '#fff', borderRadius: 2, lineHeight: 0, flexShrink: 0 }}><QRCodeSVG value={share} size={80} level="M" role="img" aria-label={t('tryout_backup_share_qr', { n: index + 1 })} /></Box>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="subtitle2">{t('tryout_backup_share_title', { n: index + 1 })}</Typography>
                    <Stack direction="row" gap={1} sx={{ mt: 0.75 }}>
                      <Button size="small" startIcon={<DownloadOutlineIcon />} onClick={() => void saveShareFile(share, index)}>{t('tryout_backup_save')}</Button>
                      <Button size="small" startIcon={<CopyOutlineIcon />} onClick={() => void copySecret(share, t('tryout_backup_share_title', { n: index + 1 }))}>{t('tryout_backup_copy')}</Button>
                    </Stack>
                  </Box>
                </Stack>)}
              </Stack>}
          <Alert severity="warning">{method === 'phrase' ? t('tryout_backup_warning_phrase') : t('tryout_backup_warning_shares')}</Alert>
          <FormControlLabel control={<Checkbox checked={saved} disabled={method === 'phrase' ? !revealed : shares.length < 3} onChange={event => setSaved(event.target.checked)} />}
            label={<Typography variant="body2">{method === 'phrase' ? t('tryout_backup_saved_phrase') : t('tryout_backup_saved_shares')}</Typography>} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>}
  </BottomSheet>
}
