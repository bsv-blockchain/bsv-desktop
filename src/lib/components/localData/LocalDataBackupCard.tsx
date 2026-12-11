/**
 * Settings → Backup: "Settings and notes". The recovery phrase brings the wallet back, but address
 * contacts, payment notes, apps and preferences live on this computer; this saves them to a file
 * locked by the wallet, and brings them in on another computer.
 */
import { useState } from 'react'
import { Button, Paper, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { DocumentTextOutlineIcon, DownloadOutlineIcon } from '../icons'
import LocalDataSheet, { type LocalDataSheetMode } from './LocalDataSheet'

export default function LocalDataBackupCard () {
  const { t } = useTranslation()
  const [mode, setMode] = useState<LocalDataSheetMode | null>(null)
  const [lastMode, setLastMode] = useState<LocalDataSheetMode>('save')
  const openSheet = (next: LocalDataSheetMode) => { setLastMode(next); setMode(next) }

  return <Paper component="section" aria-labelledby="localdata-backup-heading" elevation={0} sx={{ p: 3, borderRadius: 4 }}>
    <Typography id="localdata-backup-heading" variant="h4" component="h2" sx={{ mb: 1 }}>{t('localdata_card_title')}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'balance' }}>{t('localdata_card_body')}</Typography>
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      <Button id="localdata-save" variant="outlined" startIcon={<DownloadOutlineIcon />} onClick={() => openSheet('save')}>{t('localdata_save_title')}</Button>
      <Button id="localdata-bring" startIcon={<DocumentTextOutlineIcon />} onClick={() => openSheet('bring')}>{t('localdata_bring_title')}</Button>
    </Stack>
    <LocalDataSheet open={mode !== null} mode={mode ?? lastMode} onClose={() => setMode(null)} />
  </Paper>
}
