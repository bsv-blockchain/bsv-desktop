/**
 * "Save settings and notes to a file" and "Bring settings and notes from a file".
 *
 * Both list what is included, item by item with a count ("Address contacts 12"), each ticked, so
 * the person can leave things out. Saving locks the file with the wallet itself (no password to
 * remember: services/localData/file.ts). Bringing in opens a file (or the one that came with a
 * wallet data file), merges it without removing anything here, and can, if asked, use the file's
 * settings in place of this computer's.
 */
import { bringMessages, withMessages } from '../../services/messaging/backup'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, Switch, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import BottomSheet from '../BottomSheet'
import { useExportDataToFile } from '../../utils/exportDataToFile'
import { recentsStorageKey } from '../../pages/Dashboard/Payments/recentRecipients'
import {
  announceLocalDataChange, applyLocalData, collectLocalData, MESSAGES_ITEM, openSettingsFile, pickLocalData, sealLocalData, settingsFileName,
  SettingsFileError, SETTINGS_FILE_EXTENSION, summarizeLocalData, type LocalDataBundle, type LocalDataGroup, type LocalDataSummaryRow,
} from '../../services/localData'
import { useLocalDataWallet } from './useLocalDataWallet'

export type LocalDataSheetMode = 'save' | 'bring'

const GROUP_LABELS: Record<LocalDataGroup, string> = {
  people: 'localdata_group_people',
  apps: 'localdata_group_apps',
  preferences: 'localdata_group_preferences',
}
const GROUPS: LocalDataGroup[] = ['people', 'apps', 'preferences']

const problemKey = (error: unknown): string => {
  if (error instanceof SettingsFileError) {
    return { 'other-wallet': 'localdata_error_other_wallet', newer: 'localdata_error_newer', damaged: 'localdata_error_damaged', 'not-settings': 'localdata_error_not_settings' }[error.problem]
  }
  return 'localdata_error_generic'
}

export default function LocalDataSheet ({ open, mode, onClose, fileText }: {
  open: boolean
  mode: LocalDataSheetMode
  onClose: () => void
  /** a settings file already at hand (one that came with a wallet data file); bring mode only */
  fileText?: string | null
}) {
  const { t } = useTranslation()
  const baseId = useId()
  const { scope, wallet, originator } = useLocalDataWallet()
  const exportFile = useExportDataToFile()
  const fileInput = useRef<HTMLInputElement>(null)

  const [bundle, setBundle] = useState<LocalDataBundle | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [replace, setReplace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ restart: boolean } | null>(null)

  const rows = useMemo<LocalDataSummaryRow[]>(() => bundle ? summarizeLocalData(bundle) : [], [bundle])

  const show = (next: LocalDataBundle | null) => {
    setBundle(next)
    setTicked(new Set(next ? summarizeLocalData(next).map(row => row.id) : []))
  }

  const openText = async (text: string) => {
    if (!wallet || !scope) return
    setBusy(true); setError('')
    try { show(await openSettingsFile(text, wallet, originator, scope.identityKey)) }
    catch (e) { show(null); setError(t(problemKey(e))) }
    finally { setBusy(false) }
  }

  // A fresh start each time it opens: saving reads this computer now; bringing in opens the file at hand.
  useEffect(() => {
    if (!open) return
    setError(''); setDone(null); setReplace(false); setBusy(false)
    if (mode === 'save') {
      const collected = scope ? collectLocalData(scope.identityKey, scope.chain, { profileId: scope.profileId }) : null
      show(collected)
      // Message history too, when Messages is open for this profile (read in the background).
      if (collected) void withMessages(collected).then(full => { if (full !== collected) { setBundle(full); setTicked(prev => new Set([...prev, MESSAGES_ITEM])) } }).catch(() => undefined)
    }
    else { show(null); if (fileText) void openText(fileText) }
  }, [open, mode, fileText, scope?.identityKey, scope?.chain, scope?.profileId]) // eslint-disable-line react-hooks/exhaustive-deps

  const readFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 80 * 1024 * 1024) { setError(t('localdata_error_not_settings')); return }
    try { await openText(await file.text()) } catch { setError(t('localdata_error_generic')) }
  }

  const toggle = (id: string) => setTicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const chosen = rows.filter(row => ticked.has(row.id)).map(row => row.id)

  const save = async () => {
    if (!bundle || !wallet || !chosen.length) return
    setBusy(true); setError('')
    try {
      const text = await sealLocalData(pickLocalData(bundle, chosen), wallet, originator)
      // The save dialog and its toast say what happened; cancelling keeps the sheet open.
      if (await exportFile({ data: text, filename: settingsFileName(), type: 'text/plain' })) onClose()
    } catch { setError(t('localdata_error_save')) }
    finally { setBusy(false) }
  }

  const bring = () => {
    if (!bundle || !scope || !chosen.length) return
    setError('')
    try {
      const result = applyLocalData(bundle, { scope, mode: replace ? 'replace' : 'merge', only: chosen })
      if (chosen.includes(MESSAGES_ITEM)) void bringMessages(bundle).catch(() => undefined)
      announceLocalDataChange(['main', 'test', scope.chain].map(network => recentsStorageKey(scope.identityKey, network)))
      setDone({ restart: result.needsRestart })
    } catch { setError(t('localdata_error_generic')) }
  }

  const restart = () => { try { void (window as any).electronAPI?.app?.restart?.() } catch { /* the settings apply on the next start */ } }

  const ready = !!wallet && !!scope
  const title = mode === 'save' ? t('localdata_save_title') : t('localdata_bring_title')
  const description = mode === 'save' ? t('localdata_save_body') : t('localdata_bring_body')

  const actions = done
    ? <>
      {done.restart && <Button onClick={restart} sx={{ borderRadius: 999, px: 2 }}>{t('localdata_restart')}</Button>}
      <Button variant="contained" disableElevation onClick={onClose} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>{t('localdata_done')}</Button>
    </>
    : <>
      <Button onClick={onClose} disabled={busy} sx={{ borderRadius: 999, px: 2 }}>{t('localdata_cancel')}</Button>
      {mode === 'bring' && !bundle
        ? <Button variant="contained" disableElevation disabled={busy || !ready} onClick={() => fileInput.current?.click()} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>{busy ? t('localdata_opening') : t('localdata_choose_file')}</Button>
        : <Button variant="contained" disableElevation disabled={busy || !ready || !chosen.length} onClick={() => void (mode === 'save' ? save() : bring())} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>
          {mode === 'save' ? (busy ? t('localdata_saving') : t('localdata_save_button')) : t('localdata_bring_button')}
        </Button>}
    </>

  return <BottomSheet open={open} onClose={onClose} busy={busy} title={title} description={description} actions={actions}>
    <input ref={fileInput} type="file" accept={`${SETTINGS_FILE_EXTENSION},application/json,text/plain`} hidden aria-hidden="true" tabIndex={-1}
      onChange={event => { void readFile(event.target.files?.[0]); event.target.value = '' }} />
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {!ready && <Alert severity="info" sx={{ mb: 2 }}>{t('localdata_needs_wallet')}</Alert>}

    {done
      ? <Box role="status"><Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 0.5 }}>{t('localdata_bring_done')}</Typography>
        <Typography variant="body2" color="text.secondary">{done.restart ? t('localdata_bring_done_restart') : t('localdata_bring_done_body')}</Typography></Box>
      : bundle && <>
        {rows.length === 0
          ? <Typography variant="body2" color="text.secondary">{mode === 'save' ? t('localdata_nothing_to_save') : t('localdata_nothing_in_file')}</Typography>
          : <Box component="fieldset" disabled={busy} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
            <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>{mode === 'save' ? t('localdata_choose_save') : t('localdata_choose_bring')}</Typography>
            {GROUPS.map(group => {
              const inGroup = rows.filter(row => row.group === group)
              if (!inGroup.length) return null
              return <Box key={group} sx={{ mb: 1.5 }}>
                <Typography variant="caption" color="text.secondary" component="h3" sx={{ display: 'block', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', px: 1, mb: 0.25 }}>{t(GROUP_LABELS[group])}</Typography>
                <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} gap={0.25}>
                  {inGroup.map(row => {
                    const labelId = `${baseId}-${row.id}`
                    return <Box component="li" key={row.id}>
                      <Stack component="label" direction="row" alignItems="center" gap={1.5} sx={{ px: 1, py: 0.5, borderRadius: 3, cursor: busy ? 'default' : 'pointer', '&:hover': { bgcolor: theme => busy ? undefined : theme.tokens.fillTertiary } }}>
                        <Checkbox checked={ticked.has(row.id)} onChange={() => toggle(row.id)} inputProps={{ 'aria-labelledby': labelId }} sx={{ p: 0.75 }} />
                        <Typography id={labelId} variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                          {t(row.label)}{row.group !== 'preferences' && <Box component="span" sx={visuallyHidden}>{`: ${row.count.toLocaleString()}`}</Box>}
                        </Typography>
                        {row.group !== 'preferences' && <Typography aria-hidden="true" variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{row.count.toLocaleString()}</Typography>}
                      </Stack>
                    </Box>
                  })}
                </Stack>
              </Box>
            })}
          </Box>}
        {mode === 'bring' && rows.length > 0 && <>
          <FormControlLabel sx={{ mt: 1, alignItems: 'flex-start', ml: 0, gap: 1 }} control={<Switch checked={replace} onChange={event => setReplace(event.target.checked)} disabled={busy} />}
            label={<Box sx={{ pt: 0.75 }}><Typography variant="body2">{t('localdata_replace_label')}</Typography><Typography variant="caption" color="text.secondary">{t('localdata_replace_hint')}</Typography></Box>} />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>{t('localdata_merge_note')}</Typography>
        </>}
        {mode === 'save' && rows.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{t('localdata_save_lock_note')}</Typography>}
      </>}
    {mode === 'bring' && !bundle && !done && !busy && ready && <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', textWrap: 'balance' }}>{t('localdata_bring_pick_hint')}</Typography>}
  </BottomSheet>
}
