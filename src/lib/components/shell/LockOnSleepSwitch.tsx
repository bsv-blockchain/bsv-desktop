/**
 * "Lock when the computer sleeps or locks" (on by default): the switch for a Settings row.
 *
 * Settings rows give the control the ids of their title and hint, so the switch is named and
 * described by the visible text (WCAG 1.3.1, 4.1.2). Without them it names itself. The row's
 * text is exported as LOCK_ON_SLEEP_TITLE_KEY and LOCK_ON_SLEEP_HINT_KEY.
 */
import { useEffect, useState } from 'react'
import { Switch } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { LOCK_ON_SLEEP_CHANGED_EVENT, LOCK_ON_SLEEP_KEY, readLockOnSleep, writeLockOnSleep } from './autoLock'

export const LOCK_ON_SLEEP_TITLE_KEY = 'startx_lock_on_sleep_title'
export const LOCK_ON_SLEEP_HINT_KEY = 'startx_lock_on_sleep_hint'

export interface LockOnSleepSwitchProps {
  /** Id of the visible label; the switch is named by it. */
  titleId?: string
  /** Id of the visible description. */
  hintId?: string
  /** For the Settings row, like `id` on other controls. */
  id?: string
}

export default function LockOnSleepSwitch({ titleId, hintId, id }: LockOnSleepSwitchProps) {
  const { t } = useTranslation()
  const [on, setOn] = useState(() => readLockOnSleep())

  // Changed elsewhere (another Settings view, the palette, another window): follow it.
  useEffect(() => {
    const sync = () => setOn(readLockOnSleep())
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === LOCK_ON_SLEEP_KEY) sync() }
    window.addEventListener(LOCK_ON_SLEEP_CHANGED_EVENT, sync)
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener(LOCK_ON_SLEEP_CHANGED_EVENT, sync); window.removeEventListener('storage', onStorage) }
  }, [])

  return (
    <Switch
      id={id}
      checked={on}
      onChange={event => { setOn(event.target.checked); writeLockOnSleep(event.target.checked) }}
      inputProps={{
        ...(titleId ? { 'aria-labelledby': titleId } : { 'aria-label': t(LOCK_ON_SLEEP_TITLE_KEY) }),
        ...(hintId ? { 'aria-describedby': hintId } : {}),
      }}
    />
  )
}
