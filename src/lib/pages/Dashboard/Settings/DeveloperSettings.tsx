/**
 * Wallet settings → Advanced → Developer: switches for testing, kept on this computer
 * (utils/devSettings.ts). For now one: skip the phrase / shares check when setting up a wallet.
 */
import { useEffect, useState } from 'react'
import { Box, Paper, Stack, Switch, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { DEV_SETTINGS_CHANGED_EVENT, readSkipBackupCheck, writeSkipBackupCheck } from '../../../utils/devSettings'

export default function DeveloperSettings() {
  const { t } = useTranslation()
  const [skipCheck, setSkipCheck] = useState(readSkipBackupCheck)
  useEffect(() => {
    const changed = () => setSkipCheck(readSkipBackupCheck())
    window.addEventListener(DEV_SETTINGS_CHANGED_EVENT, changed)
    return () => window.removeEventListener(DEV_SETTINGS_CHANGED_EVENT, changed)
  }, [])

  return <Paper component="section" id="developer-settings" aria-labelledby="developer-settings-heading" elevation={0} sx={{ p: 3, mb: 4, bgcolor: 'background.paper', borderRadius: 4, outline: 'none' }}>
    <Typography id="developer-settings-heading" variant="h4" component="h2" sx={{ mb: 1 }}>{t('dev_settings_title')}</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5, maxWidth: '68ch', textWrap: 'pretty' }}>{t('dev_settings_intro')}</Typography>
    <Stack component="label" direction="row" alignItems="center" gap={2} sx={{ px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, cursor: 'pointer' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id="dev-skip-check-title" variant="subtitle2">{t('dev_skip_backup_check_title')}</Typography>
        <Typography id="dev-skip-check-hint" variant="caption" color="text.secondary" sx={{ display: 'block', textWrap: 'pretty' }}>{t('dev_skip_backup_check_hint')}</Typography>
      </Box>
      <Switch checked={skipCheck} onChange={event => { setSkipCheck(event.target.checked); writeSkipBackupCheck(event.target.checked) }}
        inputProps={{ id: 'dev-skip-check', 'aria-labelledby': 'dev-skip-check-title', 'aria-describedby': 'dev-skip-check-hint' }} />
    </Stack>
  </Paper>
}
