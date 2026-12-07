/**
 * Sends the tray menu its words in the app's language (electron/tray.ts falls back to English).
 * Mounted at the app's root, so the locked menu is translated too; sent again when the language
 * changes. Values keep their {{placeholders}}: the tray fills in counts and versions itself.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

const KEYS = [
  'tray_wallet_locked', 'tray_unlock_hint', 'tray_unlock', 'tray_balance_hidden', 'tray_my_wallet', 'tray_pay', 'tray_pay_again',
  'tray_get_paid', 'tray_requests', 'tray_approvals', 'tray_activity', 'tray_copy_key', 'tray_lock', 'tray_open', 'tray_about',
  'tray_updates', 'tray_start_with_computer', 'tray_keep_in_dock', 'tray_settings', 'tray_quit', 'tray_quit_named',
  'tray_tip_requests', 'tray_tip_approvals', 'tray_running_title', 'tray_running_body_mac', 'tray_running_body_win',
  'tray_running_body_linux', 'tray_update_available_title', 'tray_update_available_body', 'tray_up_to_date_title',
  'tray_up_to_date_body', 'tray_update_failed_title', 'tray_update_failed_body',
] as const

export default function TrayLabels() {
  const { t, i18n } = useTranslation()
  useEffect(() => {
    const send = window.electronAPI?.tray?.setLabels
    if (!send) return
    // Placeholders pass through untouched: interpolation is skipped.
    send(Object.fromEntries(KEYS.map(key => [key, t(key, { interpolation: { skipOnVariables: true }, count: '{{count}}', version: '{{version}}' } as any) as string])))
  }, [t, i18n.language])
  return null
}
