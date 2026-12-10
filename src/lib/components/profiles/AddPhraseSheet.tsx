/**
 * "Add a recovery phrase", for a wallet opened with a private key (Profiles sheet). The wallet
 * stays as it is and becomes the first of its profiles; new profiles come from the phrase
 * (WalletService.upgradeToRecoveryPhrase).
 *
 * Four steps: what changes; the new phrase (shown on request, copy or file); three words checked
 * back; done. While the phrase is on screen the window is kept out of screenshots and the words
 * blur when the window loses focus, as in the try-out backup.
 */
import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import BottomSheet from '../BottomSheet'
import RecoveryPhrase from '../RecoveryPhrase'
import { CheckmarkIcon, CopyOutlineIcon, DownloadOutlineIcon, EyeOutlineIcon } from '../icons'
import PhraseCheck from '../../pages/Greeter/PhraseCheck'
import { makePhraseCheck, phraseCheckPassed } from '../../pages/Greeter/phraseCheckModel'
import { generateRecoveryPhrase } from '../../utils/mnemonicRecovery'
import { useExportDataToFile } from '../../utils/exportDataToFile'
import { toast } from '../../utils/toast'

type Step = 'intro' | 'save' | 'check' | 'done'

export default function AddPhraseSheet ({ open, onClose, onConfirm, onAddProfile }: {
  open: boolean
  onClose: () => void
  /** Adds the phrase (and reconnects apps); throws with a message the person can read. */
  onConfirm: (phrase: string) => Promise<void>
  /** After it's done: straight to adding the first new profile. */
  onAddProfile: () => void
}) {
  const { t } = useTranslation()
  const exportFile = useExportDataToFile()
  const [step, setStep] = useState<Step>('intro')
  const [phrase, setPhrase] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [saved, setSaved] = useState(false)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [away, setAway] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const questions = useMemo(() => phrase ? makePhraseCheck(phrase) : [], [phrase])

  // A new phrase each time it opens; the old one never lingers.
  useEffect(() => {
    if (!open) return
    setStep('intro'); setPhrase(generateRecoveryPhrase()); setRevealed(false); setSaved(false); setPicks({}); setError(''); setBusy(false)
  }, [open])
  useEffect(() => {
    if (!open) return
    void window.electronAPI?.setContentProtection?.(true)
    const blur = () => setAway(true)
    const focus = () => setAway(false)
    window.addEventListener('blur', blur); window.addEventListener('focus', focus)
    return () => { void window.electronAPI?.setContentProtection?.(false); window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); setAway(false) }
  }, [open])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(phrase)
      toast.success(t('tryout_backup_copied', { what: t('tryout_backup_tab_phrase') }))
      window.setTimeout(() => { void window.electronAPI?.clearClipboardIf?.(phrase) }, 60_000)
    } catch { setError(t('tryout_backup_copy_failed')) }
  }
  const saveFile = () => exportFile({ data: `BSV Wallet recovery phrase\n\n${phrase}\n\nThis phrase restores every profile of this wallet, including the wallet you first opened with a private key.\n\nKeep this file private. Anyone with this recovery phrase can spend your funds.`, filename: 'BSV Wallet recovery phrase.txt', type: 'text/plain' })

  const confirm = async () => {
    if (busy || !phraseCheckPassed(questions, picks)) return
    setBusy(true); setError('')
    try {
      await onConfirm(phrase)
      setStep('done')
    } catch (problem) {
      setError((problem as Error)?.message || t('addphrase_failed'))
    } finally { setBusy(false) }
  }

  const points = [t('addphrase_pt_same'), t('addphrase_pt_profiles'), t('addphrase_pt_restore')]

  return <BottomSheet open={open} onClose={busy ? () => {} : onClose} busy={busy} width="sm"
    title={step === 'check' ? t('tryout_backup_check_words_title') : step === 'done' ? t('addphrase_done_title') : t('addphrase_title')}
    description={step === 'intro' ? t('addphrase_intro') : step === 'save' ? t('addphrase_save_body') : step === 'check' ? t('tryout_backup_check_words_body') : t('addphrase_done_body')}
    onBack={step === 'save' ? () => setStep('intro') : step === 'check' && !busy ? () => setStep('save') : undefined}
    actions={step === 'intro'
      ? <Button variant="contained" size="large" fullWidth onClick={() => setStep('save')}>{t('addphrase_start')}</Button>
      : step === 'save'
        ? <Button variant="contained" size="large" fullWidth disabled={!revealed || !saved} onClick={() => { setPicks({}); setStep('check') }}>{t('tryout_backup_continue')}</Button>
        : step === 'check'
          ? <Button variant="contained" size="large" fullWidth disabled={busy || !phraseCheckPassed(questions, picks)} onClick={() => void confirm()} aria-busy={busy}
              startIcon={busy ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}>{busy ? t('addphrase_adding') : t('addphrase_confirm')}</Button>
          : <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
              <Button variant="outlined" size="large" sx={{ flex: '1 1 0' }} onClick={onClose}>{t('addphrase_close')}</Button>
              <Button variant="contained" size="large" sx={{ flex: '1 1 0' }} onClick={onAddProfile}>{t('addphrase_add_profile')}</Button>
            </Stack>}>
    {step === 'intro' && (
      <Stack component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {points.map(point => (
          <Stack component="li" key={point} direction="row" gap={1.25} alignItems="flex-start">
            <Box aria-hidden sx={{ width: 22, height: 22, mt: '1px', flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'text.primary', color: 'background.paper' }}><CheckmarkIcon sx={{ fontSize: 14 }} /></Box>
            <Typography variant="body1" sx={{ textWrap: 'pretty' }}>{point}</Typography>
          </Stack>
        ))}
      </Stack>
    )}
    {step === 'save' && (
      <Stack spacing={2.5}>
        <RecoveryPhrase phrase={phrase} concealed={!revealed || away} />
        {revealed
          ? <Stack direction="row" gap={1} justifyContent="center">
              <Button startIcon={<CopyOutlineIcon />} onClick={() => void copy()}>{t('tryout_backup_copy')}</Button>
              <Button startIcon={<DownloadOutlineIcon />} onClick={() => void saveFile()}>{t('tryout_backup_save_file')}</Button>
            </Stack>
          : <Button variant="contained" startIcon={<EyeOutlineIcon />} onClick={() => setRevealed(true)} sx={{ alignSelf: 'center', borderRadius: 999, px: 2.5 }}>{t('tryout_backup_show')}</Button>}
        <Alert severity="warning">{t('tryout_backup_warning_phrase')}</Alert>
        <FormControlLabel control={<Checkbox checked={saved} disabled={!revealed} onChange={event => setSaved(event.target.checked)} />}
          label={<Typography variant="body2">{t('tryout_backup_saved_phrase')}</Typography>} />
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    )}
    {step === 'check' && (
      <Stack spacing={2}>
        <PhraseCheck questions={questions} picks={picks} onPick={(position, word) => setPicks(current => ({ ...current, [position]: word }))} />
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    )}
  </BottomSheet>
}
