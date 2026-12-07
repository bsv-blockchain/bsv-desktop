/**
 * Import contacts from a CSV file: what the file holds first (to add, already saved, not valid),
 * and what saving costs (each person is a small wallet transaction; addresses stay on this
 * computer), then saving them one at a time with progress. Addresses go first (instant), then
 * people. Stop finishes the one being saved and stops; a failure stops too and says why.
 */
import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from '../../../components/identifier/IdentifierTerm'

import BottomSheet from '../../../components/BottomSheet'
import { toast } from '../../../utils/toast'
import { plainWalletError } from '../../../utils/walletErrors'
import type { ImportPlan } from './contactsCsv'
import { findContact } from './contactsModel'
import { useContacts } from './useContacts'

export default function ImportContactsSheet({ plan, onClose, onChooseAnother }: {
  /** what the chosen file would add; null when the sheet is closed */
  plan: ImportPlan | null
  onClose: () => void
  onChooseAnother: () => void
}) {
  const { t } = useTranslation()
  const { contacts, save } = useContacts()
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState('')
  const stop = useRef(false)
  // Keep showing the plan while the sheet slides away.
  const [shown, setShown] = useState<ImportPlan | null>(plan)
  useEffect(() => { if (plan) { setShown(plan); setProgress(null); setError(''); stop.current = false } }, [plan])
  const view = plan ?? shown
  if (!view) return null

  const people = view.add.filter(contact => contact.kind === 'identity').length
  const addresses = view.add.length - people
  const saving = !!progress && progress.done < progress.total && !error
  // After a stop or a failure, what is still to save (anything saved meanwhile is skipped, so no one is paid for twice).
  const remaining = view.add.filter(contact => !findContact(contacts, contact.recipient))

  const run = async () => {
    if (saving || !remaining.length) return
    // Addresses first: they are instant and free. Then people, one wallet transaction each.
    const queue = [...remaining.filter(contact => contact.kind === 'address'), ...remaining.filter(contact => contact.kind === 'identity')]
    stop.current = false
    setError('')
    setProgress({ done: 0, total: queue.length })
    let done = 0
    for (const contact of queue) {
      if (stop.current) break
      try { await save(contact) } catch (problem) {
        setError(t('actcon_import_partial', { done, total: queue.length, error: plainWalletError((problem as Error)?.message || '', t) || t('contacts_save_failed') }))
        setProgress({ done, total: queue.length })
        return
      }
      done++
      setProgress({ done, total: queue.length })
    }
    if (stop.current && done < queue.length) { toast.info(t('actcon_import_stopped', { done, total: queue.length })); onClose(); return }
    toast.success(t('actcon_import_done', { count: done }))
    onClose()
  }

  const count = (label: string) => <Typography component="li" variant="body2" sx={{ py: 0.5 }}>{label}</Typography>
  return <BottomSheet open={!!plan} onClose={onClose} busy={saving} width="xs" title={t('actcon_import_title')}
    actions={remaining.length || saving
      ? saving
        ? <Button size="large" variant="outlined" fullWidth onClick={() => { stop.current = true }}>{t('actcon_import_stop')}</Button>
        : <Button size="large" variant="contained" fullWidth onClick={() => void run()}>{t('actcon_import_save', { count: remaining.length })}</Button>
      : <Button size="large" variant="outlined" fullWidth onClick={onChooseAnother}>{t('actcon_import_choose_another')}</Button>}>
    <Stack spacing={2}>
      <Box component="ul" sx={{ listStyle: 'none', p: 2, m: 0, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
        {count(t('actcon_import_to_add', { count: view.add.length }))}
        {view.already > 0 && count(t('actcon_import_already', { count: view.already }))}
        {view.invalid > 0 && count(t('actcon_import_invalid', { count: view.invalid }))}
      </Box>
      {!view.add.length && <Typography variant="body2" color="text.secondary">{view.already ? t('actcon_import_nothing_new') : t('actcon_import_empty')}</Typography>}
      {view.invalid > 0 && <Typography variant="caption" color="text.secondary"><Trans i18nKey="actcon_import_invalid_hint" components={{ id: <IdentifierTerm about="theirs" /> }} /></Typography>}
      {people > 0 && <Alert severity="info">{t('actcon_import_people_cost', { count: people })}</Alert>}
      {addresses > 0 && <Typography variant="body2" color="text.secondary">{t('actcon_import_addresses_local', { count: addresses })}</Typography>}
      {progress && <Box>
        <LinearProgress variant="determinate" value={progress.total ? (progress.done / progress.total) * 100 : 0} aria-label={t('actcon_import_title')} sx={{ borderRadius: 999 }} />
        <Typography variant="caption" color="text.secondary" aria-hidden="true" sx={{ display: 'block', mt: 0.75 }}>{t('actcon_import_progress', { done: progress.done, total: progress.total })}</Typography>
        {/* Announced as it goes, and when it finishes or stops. */}
        <Box role="status" sx={visuallyHidden}>{t('actcon_import_progress', { done: progress.done, total: progress.total })}</Box>
      </Box>}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  </BottomSheet>
}
