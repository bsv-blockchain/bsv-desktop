/**
 * Lock, one click from every page (as 1Password, Bitwarden and Rabby keep it): a padlock beside
 * the profile button. It locks at once, the same as ⌘L, Settings → Lock now and the tray; the lock
 * screen offers unlocking again (with Touch ID where it's on). Quiet like the header's other icon
 * buttons: no fill until hovered.
 */
import { IconButton } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { LockClosedOutlineIcon } from '../../components/icons'
import { ShortcutTooltip } from '../../components/shell/Kbd'
import { LOCK_WALLET_EVENT } from '../../components/shell/autoLock'
import { ariaKeyShortcuts, isMacPlatform } from '../../components/shell/shortcuts'

export default function HeaderLockButton() {
  const { t } = useTranslation()
  return <ShortcutTooltip label={t('cmd_lock')} shortcut="mod+L">
    <IconButton aria-label={t('cmd_lock')} aria-keyshortcuts={ariaKeyShortcuts('mod+L', isMacPlatform())}
      onClick={() => window.dispatchEvent(new CustomEvent(LOCK_WALLET_EVENT, { detail: {} }))} sx={{ color: 'text.secondary' }}>
      <LockClosedOutlineIcon sx={{ fontSize: 19 }} />
    </IconButton>
  </ShortcutTooltip>
}
