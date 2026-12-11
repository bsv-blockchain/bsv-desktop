/**
 * Wallet settings → This profile: auto-lock and notifications can differ for this profile ("Use
 * for this profile only"). Off by default, the profile follows Settings; on, its own choice is kept
 * on this computer by identity key (utils/profileSettings.ts) and applies while it is open.
 *
 * Each control sits in a Settings row (settingsRows.tsx), so the row's title and hint name and
 * describe it (WCAG 1.3.1, 4.1.2); the "this profile only" switch adds its own visible label.
 */
import { useEffect, useId, useState } from 'react'
import { FormControlLabel, MenuItem, Select, Stack, Switch } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_KEY, AUTO_LOCK_LABEL_KEYS, AUTO_LOCK_OPTIONS, readAutoLockMinutes } from '../../../components/shell/autoLock'
import { NOTIFICATIONS_KEY, readAppNotificationsEnabled, subscribeNotificationsEnabled } from '../../../utils/notificationSettings'
import { PROFILE_SETTINGS_CHANGED_EVENT, PROFILE_SETTINGS_KEY, readProfileOverrides, writeProfileOverrides, type ProfileOverrides } from '../../../utils/profileSettings'

/** This profile's own settings, kept in step with changes made anywhere. */
function useOverrides(identityKey: string): ProfileOverrides {
  const [overrides, setOverrides] = useState(() => readProfileOverrides(identityKey))
  useEffect(() => {
    const reread = () => setOverrides(readProfileOverrides(identityKey))
    reread()
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === PROFILE_SETTINGS_KEY) reread() }
    window.addEventListener(PROFILE_SETTINGS_CHANGED_EVENT, reread)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(PROFILE_SETTINGS_CHANGED_EVENT, reread); window.removeEventListener('storage', onStorage) }
  }, [identityKey])
  return overrides
}

function useAppAutoLock(): number {
  const [minutes, setMinutes] = useState(() => readAutoLockMinutes())
  useEffect(() => {
    const reread = () => setMinutes(readAutoLockMinutes())
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === AUTO_LOCK_KEY) reread() }
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, reread)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, reread); window.removeEventListener('storage', onStorage) }
  }, [])
  return minutes
}

function useAppNotifications(): boolean {
  const [on, setOn] = useState(() => readAppNotificationsEnabled())
  useEffect(() => {
    const stop = subscribeNotificationsEnabled(setOn)
    const onStorage = (event: StorageEvent) => { if (event.key === NOTIFICATIONS_KEY) setOn(readAppNotificationsEnabled()) }
    window.addEventListener('storage', onStorage)
    return () => { stop(); window.removeEventListener('storage', onStorage) }
  }, [])
  return on
}

/** "Use for this profile only": named by its own label and the row's title ("… Lock automatically"). */
function ThisProfileOnly({ checked, onChange, titleId }: { checked: boolean; onChange: (on: boolean) => void; titleId: string }) {
  const { t } = useTranslation()
  const labelId = `${useId()}-only`
  return <FormControlLabel sx={{ mr: 0 }}
    control={<Switch checked={checked} onChange={event => onChange(event.target.checked)} inputProps={{ 'aria-labelledby': `${labelId} ${titleId}` }} />}
    label={<span id={labelId}>{t('profiles_prefs_this_only')}</span>} />
}

export function ProfileAutoLockControl({ identityKey, titleId, hintId }: { identityKey: string; titleId: string; hintId: string }) {
  const { t } = useTranslation()
  const overrides = useOverrides(identityKey)
  const appWide = useAppAutoLock()
  const own = overrides.autoLockMinutes !== undefined && (AUTO_LOCK_OPTIONS as readonly number[]).includes(overrides.autoLockMinutes)
  const value = own ? overrides.autoLockMinutes! : appWide
  return <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} gap={1.5}>
    {/* Turning it on starts from the app's current choice, so nothing changes until a new one is picked. */}
    <ThisProfileOnly checked={own} titleId={titleId} onChange={on => writeProfileOverrides(identityKey, { autoLockMinutes: on ? appWide : null })} />
    <Select size="small" value={value} disabled={!own} onChange={event => writeProfileOverrides(identityKey, { autoLockMinutes: Number(event.target.value) })}
      labelId={titleId} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ minWidth: 160 }}>
      {AUTO_LOCK_OPTIONS.map(minutes => <MenuItem key={minutes} value={minutes}>{t(AUTO_LOCK_LABEL_KEYS[minutes])}</MenuItem>)}
    </Select>
  </Stack>
}

export function ProfileNotificationsControl({ identityKey, titleId, hintId }: { identityKey: string; titleId: string; hintId: string }) {
  const overrides = useOverrides(identityKey)
  const appWide = useAppNotifications()
  const own = typeof overrides.notifications === 'boolean'
  const value = own ? overrides.notifications! : appWide
  return <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} gap={1.5}>
    <ThisProfileOnly checked={own} titleId={titleId} onChange={on => writeProfileOverrides(identityKey, { notifications: on ? appWide : null })} />
    <Switch checked={value} disabled={!own} onChange={event => writeProfileOverrides(identityKey, { notifications: event.target.checked })}
      inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} />
  </Stack>
}
