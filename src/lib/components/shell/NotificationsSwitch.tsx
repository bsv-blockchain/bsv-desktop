/**
 * The "Notifications" switch (see notificationSettings.ts), for Settings: system notifications for
 * payments, payment requests and app approvals while BSV Browser is in the background.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormControlLabel, Switch, Typography, Box } from '@mui/material'
import { readNotificationsEnabled, subscribeNotificationsEnabled, writeNotificationsEnabled } from '../../utils/notificationSettings'

/** The preference, kept in step with changes made anywhere. */
export function useNotificationsEnabled(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState(readNotificationsEnabled)
  useEffect(() => subscribeNotificationsEnabled(setEnabled), [])
  return [enabled, writeNotificationsEnabled]
}

export default function NotificationsSwitch({ showDescription = true, disabled = false }: { showDescription?: boolean; disabled?: boolean }) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useNotificationsEnabled()
  return (
    <Box>
      <FormControlLabel
        control={<Switch checked={enabled} disabled={disabled} onChange={event => setEnabled(event.target.checked)} inputProps={{ 'aria-describedby': showDescription ? 'notifications-switch-description' : undefined }} />}
        label={t('notify_setting_label')}
      />
      {showDescription && (
        <Typography id="notifications-switch-description" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, maxWidth: '68ch' }}>
          {t('notify_setting_description')}
        </Typography>
      )}
    </Box>
  )
}
