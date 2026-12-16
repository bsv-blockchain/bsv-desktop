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
  // Status line, waiting items, recent activity, switches, mute, update, Dock and taskbar.
  'tray_age_day', 'tray_age_hour', 'tray_age_min', 'tray_age_now', 'tray_all_activity', 'tray_an_app',
  'tray_apps_can_reach', 'tray_copy_payment_link', 'tray_hide_balance', 'tray_locks_in', 'tray_locks_soon',
  'tray_more', 'tray_mute', 'tray_mute_hour', 'tray_mute_off', 'tray_mute_tomorrow', 'tray_muted_until',
  'tray_net_main', 'tray_net_test', 'tray_recent_apps', 'tray_recent_payment', 'tray_recent_pending',
  'tray_restart_update', 'tray_restart_update_plain', 'tray_someone', 'tray_status_checked', 'tray_status_checked_now',
  'tray_status_checking', 'tray_status_offline', 'tray_status_unreachable', 'tray_status_up_to_date',
  'tray_switch_profile', 'tray_tip_locked', 'tray_tip_paused', 'tray_tip_waiting', 'tray_unlock_hello',
  'tray_unlock_touch_id', 'tray_wait_access', 'tray_wait_request', 'tray_wait_request_hidden', 'tray_wait_spend',
  'tray_wait_spend_hidden', 'tray_review_request', 'tray_review_requests',
] as const

export default function TrayLabels() {
  const { t, i18n } = useTranslation()
  useEffect(() => {
    const send = window.electronAPI?.tray?.setLabels
    if (!send) return
    // Placeholders pass through untouched: interpolation is skipped.
    // A key not translated yet comes back as itself: left out, so the tray's English is used.
    send(Object.fromEntries(KEYS.map(key => [key, t(key, { interpolation: { skipOnVariables: true }, count: '{{count}}', version: '{{version}}', who: '{{who}}', amount: '{{amount}}', age: '{{age}}', time: '{{time}}', text: '{{text}}' } as any) as string]).filter(([key, value]) => value && value !== key)))
  }, [t, i18n.language])
  return null
}
