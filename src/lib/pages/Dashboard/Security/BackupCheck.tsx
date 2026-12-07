/**
 * "Check your backup" on the backup page (after 1Password's Watchtower reminders): once a year,
 * prove the backup you kept still restores this wallet. The phrase is never shown: pick the right
 * word for three positions from what you wrote down (the Greeter's PhraseCheck), or type two of
 * your backup shares. Passing records a fresh backup time, which resets the overview's reminder.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Box, Button, Paper, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import PhraseCheck from '../../Greeter/PhraseCheck'
import { makePhraseCheck, phraseCheckPassed } from '../../Greeter/phraseCheckModel'
import { CheckmarkCircleIcon, ShieldCheckmarkOutlineIcon } from '../../../components/icons'
import { backupCheckDue, formatBackupAge } from '../Settings/settingsHub'
import { checkShares, type BackupCheckMethod } from './backupCheckModel'

interface Props {
  /** this wallet's recovery phrase, from the vault; never rendered */
  phrase: string
  /** whether backup shares can be checked (twelve-word phrases) */
  sharesAvailable: boolean
  backedUpAt: Date | null
  /** a check opened from a link (?check=phrase) */
  initialMethod?: BackupCheckMethod | null
  /** the check passed: record the backup */
  onPassed: () => void
}

export default function BackupCheck({ phrase, sharesAvailable, backedUpAt, initialMethod = null, onPassed }: Props) {
  const { t, i18n } = useTranslation()
  const [method, setMethod] = useState<BackupCheckMethod | null>(initialMethod === 'shares' && !sharesAvailable ? 'phrase' : initialMethod)
  // A fresh set of questions each time the check opens.
  const [round, setRound] = useState(0)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [typed, setTyped] = useState(['', ''])
  const [passed, setPassed] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const panelHeading = useRef<HTMLHeadingElement | null>(null)
  const section = useRef<HTMLElement | null>(null)

  const questions = useMemo(() => method === 'phrase' && phrase ? makePhraseCheck(phrase) : [], [method, phrase, round]) // eslint-disable-line react-hooks/exhaustive-deps
  const shares = useMemo(() => method === 'shares' ? checkShares(typed, phrase) : null, [method, typed, phrase])
  const ok = method === 'phrase' ? phraseCheckPassed(questions, picks) : shares?.tone === 'ok'

  // Passing records the backup once.
  useEffect(() => {
    if (!ok || passed) return
    setPassed(true)
    onPassed()
  }, [ok]) // eslint-disable-line react-hooks/exhaustive-deps

  // Words and shares on screen: kept out of screenshots and screen sharing while the check is open.
  useEffect(() => {
    if (!method) return
    void window.electronAPI?.setContentProtection?.(true)
    return () => { void window.electronAPI?.setContentProtection?.(false) }
  }, [method])

  // Opened from a link: bring the check into view and put focus on it.
  useEffect(() => {
    if (!initialMethod) return
    section.current?.scrollIntoView?.({ block: 'start' })
    panelHeading.current?.focus()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (next: BackupCheckMethod, button: HTMLButtonElement) => {
    opener.current = button
    setMethod(next); setRound(value => value + 1); setPicks({}); setTyped(['', '']); setPassed(false)
    requestAnimationFrame(() => panelHeading.current?.focus())
  }
  const close = () => {
    setMethod(null); setPicks({}); setTyped(['', ''])
    requestAnimationFrame(() => opener.current?.focus())
  }

  const due = backupCheckDue(backedUpAt)
  const age = backedUpAt ? formatBackupAge(backedUpAt, new Date(), i18n.language) : ''
  const shareText = shares?.tone === 'ok' ? t('tryout_backup_shares_ok') : shares?.tone === 'other' ? t('tryout_backup_shares_other') : shares?.tone === 'error' ? shares.message : t('tryout_backup_shares_hint')

  return <Paper component="section" ref={section} aria-labelledby="backup-check-heading" elevation={0} sx={{ p: 3, borderRadius: 4, scrollMarginTop: 24 }}>
    <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
      <ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ color: due ? 'warning.main' : 'info.main' }} />
      <Typography id="backup-check-heading" variant="h4" component="h2">{t('sec_check_title')}</Typography>
    </Stack>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1, maxWidth: '68ch', textWrap: 'balance' }}>{t('sec_check_body')}</Typography>
    <Typography variant="body2" sx={{ mb: 2, fontWeight: 500, color: due ? 'warning.main' : 'text.primary' }}>
      {backedUpAt ? t('sec_backed_up_ago', { when: age }) : t('sec_check_never')}{due ? ` ${t('sec_check_due')}` : ''}
    </Typography>

    {!phrase ? <Alert severity="info">{t('sec_check_missing')}</Alert>
      : !method ? <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          <Button variant={due ? 'contained' : 'outlined'} onClick={event => open('phrase', event.currentTarget)}>{t('sec_check_with_phrase')}</Button>
          {sharesAvailable && <Button onClick={event => open('shares', event.currentTarget)}>{t('sec_check_with_shares')}</Button>}
        </Stack>
      : <Box role="group" aria-labelledby="backup-check-panel-heading" sx={{ mt: 1, p: 2.5, borderRadius: 3, bgcolor: 'action.hover' }}>
          <Typography id="backup-check-panel-heading" ref={panelHeading} tabIndex={-1} variant="h5" component="h3" sx={{ mb: 0.5, outline: 'none' }}>
            {method === 'phrase' ? t('tryout_backup_check_words_title') : t('tryout_backup_check_shares_title')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5, maxWidth: '68ch' }}>
            {method === 'phrase' ? t('tryout_backup_check_words_body') : t('tryout_backup_check_shares_body')}
          </Typography>
          {method === 'phrase'
            ? <PhraseCheck questions={questions} picks={picks} onPick={(position, word) => setPicks(current => ({ ...current, [position]: word }))} />
            : <Stack spacing={2}>
                {[0, 1].map(index => <TextField key={index} label={t('tryout_backup_share_n', { n: index + 1 })} value={typed[index]} disabled={passed}
                  onChange={event => setTyped(values => values.map((value, i) => i === index ? event.target.value : value))}
                  multiline minRows={2} fullWidth autoComplete="off" inputProps={{ spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off', 'aria-describedby': 'backup-check-shares-status' }} />)}
                <Stack id="backup-check-shares-status" role="status" direction="row" alignItems="center" gap={1}
                  sx={{ typography: 'caption', color: shares?.tone === 'ok' ? 'success.main' : shares?.tone === 'other' || shares?.tone === 'error' ? 'error.main' : 'text.secondary' }}>
                  {shares?.tone === 'ok' && <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 16 }} />}<span>{shareText}</span>
                </Stack>
              </Stack>}
          <Box role="status" sx={{ mt: passed ? 2 : 0 }}>
            {passed && <Alert severity="success" icon={<CheckmarkCircleIcon />}>{t('sec_check_passed')}</Alert>}
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            <Button variant={passed ? 'contained' : 'text'} onClick={close}>{passed ? t('sec_check_done') : t('sec_check_cancel')}</Button>
          </Stack>
        </Box>}
  </Paper>
}
