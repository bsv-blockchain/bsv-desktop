/**
 * Settings: how BSV Browser works on this device, for every wallet on it (after macOS settings
 * and 1Password: grouped rows, most used first). What belongs to the open wallet (backup,
 * identity, message box, storage, permissions) is on Wallet settings, one row away at the top.
 * Every row reads label and description on the left, its control or destination on the right.
 * A filter field finds any setting by name or keyword ("/" focuses it, Down moves into the
 * results), and every preference is also in the ⌘K palette.
 */
import { OPEN_FEEDBACK } from '../../../components/feedback/invitation'
import { feedbackWords } from '../../../components/feedback/words'
import { OPEN_STAR_EVENT } from '../../../utils/starPrompt'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Box, Button, InputAdornment, MenuItem, Paper, Select, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'
import { UserContext } from '../../../UserContext'
import { useLanguage, languageNames } from '../../../i18n/LanguageContext'
import { EmptyState } from '../../../components/art/EmptyState'
import { openFirstRun } from '../../../components/firstRun/firstRunStore'
import { useBridgePaused } from '../../../components/shell/useBridgePaused'
import type { HotkeyId, HotkeyState } from '../../../../global'
import LockOnSleepSwitch, { LOCK_ON_SLEEP_HINT_KEY, LOCK_ON_SLEEP_TITLE_KEY } from '../../../components/shell/LockOnSleepSwitch'
import { useNotificationsEnabled } from '../../../components/shell/NotificationsSwitch'
import { usePaymentSoundsEnabled } from '../../../components/shell/PaymentSoundsSwitch'
import { AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_LABEL_KEYS, AUTO_LOCK_OPTIONS, LOCK_WALLET_EVENT, readAutoLockMinutes, writeAutoLockMinutes } from '../../../components/shell/autoLock'
import { CashOutlineIcon, ChevronForwardIcon, DesktopOutlineIcon, GlobeOutlineIcon, LockClosedOutlineIcon, MoonOutlineIcon, SearchIcon, ShieldCheckmarkOutlineIcon, SunnyOutlineIcon, SwapHorizontalOutlineIcon, WalletOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { ShortcutTooltip } from '../../../components/shell/Kbd'
import { expandingSearchSx, useSearchField } from '../useSearchField'
import WalletAvatar from '../../../components/WalletAvatar'
import { CurrencyIcon, currencyName } from '../../../components/CurrencyIcon'
import { appsReviewPath, BACKUP_CHECK_PATH, BACKUP_PATH, filterSettings, formatBackupAge, RECOMMENDED_AUTO_LOCK_MINUTES, reviewApps, securityOverview, type SecurityCheck, type SecurityOverview } from './settingsHub'
import { getWalletBackupTime, WALLET_BACKED_UP_EVENT } from '../../../services/walletCheck/backupMarker'
import { vaultStatus } from '../../../services/secrets'
import { biometricPlatform } from '../../../utils/lockScreen'
import ReauthSheet from '../../../components/ReauthSheet'
import { biometricsOnErrorKey, reauthMemory } from '../../../services/reauth'
import { connectedCards } from '../Apps/appsModel'
import type { RecentApp } from '../Apps/getApps'
import { useAppAccess } from '../Apps/useAppAccess'
import { focusRing, rowHover, rowPressed, SettingsSection, tonal, TONAL_BUTTON_SX, type RowSpec, type SectionSpec } from './settingsRows'
import BlockedAppsSheet, { useBlockedApps } from '../../../components/permissions/BlockedAppsSheet'
import SettingsSearchResults, { useSettingsSearch } from './SettingsSearchResults'
import { usePaymentSecurityRows } from './PaymentSecurityRows'

const networks = { main: 'Mainnet', test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }
const CURRENCIES = ['BSV', 'SATS', 'USD', 'EUR', 'GBP'] as const
/** A currency's name in the reader's language: BSV and satoshis by name, fiat as the system names it ("US Dollar", "Euro"). */

const WALLET_SETTINGS_PATH = '/dashboard/wallet-settings'
/** Every app's permissions, in one list. */
const PERMISSIONS_PATH = '/dashboard/permissions'
/** The device part of the advanced page: fees and direct payments, each opened at its section. */
const FEES_PATH = '/dashboard/settings/advanced#fee-settings-heading'
const DIRECT_PAY_PATH = '/dashboard/settings/advanced#direct-payments'

/** Every control on the right of a row has the same width, so the column lines up. */
const CONTROL_WIDTH = 272

export default function Settings() {
  const { chain, settings, updateDisplayPreferences, activeProfile, recentApps, loginType } = useContext(WalletContext)
  const { appVersion, setManualUpdateInfo } = useContext(UserContext)
  const { currentLanguage, setCurrentLanguage, supportedLanguages } = useLanguage()
  const { t, i18n } = useTranslation()
  const feedback = feedbackWords(i18n?.language)
  const [checking, setChecking] = useState(false)
  // Apps blocked from a prompt ("Don't allow and block"), on this wallet profile.
  const { apps: blockedApps } = useBlockedApps()
  const [blockedOpen, setBlockedOpen] = useState(false)
  const [query, setQuery] = useState('')
  const results = useRef<HTMLDivElement | null>(null)
  const history = useHistory()
  const openNetwork = () => window.dispatchEvent(new CustomEvent('open-network-settings'))
  const lockNow = () => window.dispatchEvent(new CustomEvent(LOCK_WALLET_EVENT, { detail: {} }))
  const theme = settings?.theme?.mode || 'system'
  const currency = settings?.currency || 'BSV'
  const networkName = networks[chain] || chain
  const profileName = activeProfile?.name || t('home_my_wallet')

  // Settings → Lock automatically: kept on this device; the dashboard's idle timer (useAutoLock) reads it.
  const [autoLock, setAutoLock] = useState(() => readAutoLockMinutes())
  const [notificationsOn, setNotificationsOn] = useNotificationsEnabled()
  const [paymentSoundsOn, setPaymentSoundsOn] = usePaymentSoundsEnabled()
  const chooseAutoLock = (minutes: number) => { writeAutoLockMinutes(minutes); setAutoLock(readAutoLockMinutes()) }
  useEffect(() => {
    const sync = () => setAutoLock(readAutoLockMinutes())
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, sync)
    return () => window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, sync)
  }, [])

  // The security checkup (after 1Password's Watchtower): backup, its yearly check, locking,
  // biometrics and the apps worth a look. Backing up happens on another page, so it is read again
  // whenever a backup is recorded.
  const [backedUpAt, setBackedUpAt] = useState<string | null>(() => activeProfile?.id?.length ? getWalletBackupTime(activeProfile.id) : null)
  useEffect(() => {
    const read = () => setBackedUpAt(activeProfile?.id?.length ? getWalletBackupTime(activeProfile.id) : null)
    read()
    window.addEventListener(WALLET_BACKED_UP_EVENT, read)
    return () => window.removeEventListener(WALLET_BACKED_UP_EVENT, read)
  }, [activeProfile?.id])
  const [biometrics, setBiometrics] = useState<{ available: boolean; on: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    void vaultStatus().then(status => { if (alive) setBiometrics({ available: !!status?.hasVault && !!status?.biometricsAvailable, on: !!status?.methods?.includes('se') }) }).catch(() => { /* not in the desktop app */ })
    return () => { alive = false }
  }, [])
  // Touch ID can be turned on any time, not only when this computer's password is set: on asks
  // for that password once (then the Touch ID prompt), off just drops it (electron/vault.ts).
  const bioName = t(`sec_item_bio_${biometricPlatform()}`)
  const [bioSheetOpen, setBioSheetOpen] = useState(false)
  const [bioBusy, setBioBusy] = useState(false)
  const changeBiometrics = async (on: boolean) => {
    if (on) { setBioSheetOpen(true); return }
    setBioBusy(true)
    try {
      const result = await window.electronAPI.vault.disableBiometrics()
      if (!result.ok) throw new Error((result as { error?: string }).error)
      setBiometrics(current => current && { ...current, on: false })
      toast.success(t('reauth_bio_off_toast', { name: bioName }))
    } catch {
      toast.error(t('reauth_bio_off_failed', { name: bioName }))
    } finally { setBioBusy(false) }
  }
  const biometricsOn = () => {
    setBioSheetOpen(false)
    // The password was just typed: secrets don't ask again for five minutes.
    reauthMemory.confirm()
    setBiometrics(current => current && { ...current, on: true })
    toast.success(t('reauth_bio_on_toast', { name: bioName }))
  }
  const biometricsSwitch = ({ titleId, hintId }: { titleId: string; hintId: string }) =>
    <Switch checked={!!biometrics?.on} disabled={bioBusy || bioSheetOpen} onChange={event => void changeBiometrics(event.target.checked)} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} />
  // Auto-pay and Touch ID for payments, for the open wallet (PaymentSecurityRows.tsx).
  const paymentSecurity = usePaymentSecurityRows({ controlWidth: CONTROL_WIDTH, biometricsOn: !!biometrics?.on })
  const connected = useMemo(() => connectedCards((recentApps || []) as RecentApp[]), [recentApps])
  const { access, loaded: accessLoaded } = useAppAccess(connected, connected.length > 0)
  // Apps are judged once each one's access is known; with none connected there is nothing to review.
  const appsKnown = connected.length > 0 && accessLoaded
  const overview = useMemo(() => securityOverview({
    backedUpAt,
    autoLockMinutes: autoLock,
    biometrics,
    apps: appsKnown ? reviewApps(connected, access) : null,
    // The yearly check runs on the recovery phrase, which only recovery-phrase wallets keep here.
    canCheckBackup: loginType === 'mnemonic',
  }), [backedUpAt, autoLock, biometrics, appsKnown, connected, access, loginType])
  const turnOnAutoLock = () => {
    chooseAutoLock(RECOMMENDED_AUTO_LOCK_MINUTES)
    toast.success(t('settings_v2_auto_lock_on_toast'))
  }
  // An auto-lock that is already on: the row takes you to its setting below.
  const focusAutoLock = () => {
    const select = document.getElementById('settings-security-heading')?.parentElement?.querySelector<HTMLElement>('[role="combobox"]')
    select?.scrollIntoView?.({ block: 'center' })
    select?.focus()
  }

  const searchField = useSearchField({
    value: query,
    onChange: setQuery,
    onDown: () => {
      const first = results.current?.querySelector<HTMLElement>('[data-roving-index][tabindex="0"], button:not([disabled]), [role="combobox"], a[href]')
      first?.focus()
      return !!first
    },
  })

  // Every section and preference, from the ⌘K palette. The wallet's own are on Wallet settings.
  usePageCommands('settings', [
    { id: 'settings.search', title: t('settings_v2_cmd_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find', 'filter', 'preferences'], perform: () => { searchField.inputRef.current?.focus() } },
    { id: 'settings.wallet-settings', title: t('wallet_settings_title'), subtitle: profileName, section: 'page', icon: WalletOutlineIcon, keywords: ['backup', 'identity', 'message box', 'storage', 'permissions', 'profile'], perform: () => history.push(WALLET_SETTINGS_PATH) },
    { id: 'settings.network', title: t('cmd_switch_network'), section: 'page', icon: GlobeOutlineIcon, subtitle: networkName, keywords: ['mainnet', 'testnet'], perform: openNetwork },
    { id: 'settings.fees', title: t('fees_title'), section: 'page', icon: CashOutlineIcon, keywords: ['fee rate', 'network fee'], perform: () => history.push(FEES_PATH) },
    { id: 'settings.direct-pay', title: t('settings_v2_privacy_title'), section: 'page', icon: SwapHorizontalOutlineIcon, keywords: ['privacy', 'peer', 'relay', 'turn', 'stun'], perform: () => history.push(DIRECT_PAY_PATH) },
    ...([['light', SunnyOutlineIcon], ['dark', MoonOutlineIcon], ['system', DesktopOutlineIcon]] as const).filter(([mode]) => mode !== theme).map(([mode, icon]) => (
      { id: `settings.theme-${mode}`, title: t(`cmd_appearance_${mode}`), section: 'page', icon, keywords: ['appearance', 'theme'], perform: () => updateDisplayPreferences({ theme: mode }) } satisfies Command)),
    ...CURRENCIES.filter(code => code !== currency).map(code => (
      { id: `settings.currency-${code}`, title: t('cmd_settings_currency', { currency: currencyName(code) }), section: 'page', icon: CashOutlineIcon, keywords: ['currency', 'unit'], perform: () => updateDisplayPreferences({ currency: code }) } satisfies Command)),
    ...AUTO_LOCK_OPTIONS.filter(minutes => minutes !== autoLock).map(minutes => (
      { id: `settings.auto-lock-${minutes}`, title: t('settings_auto_lock_title'), subtitle: t(AUTO_LOCK_LABEL_KEYS[minutes]), section: 'page', icon: LockClosedOutlineIcon, keywords: ['lock', 'auto-lock', 'idle', 'inactivity', 'timeout'], perform: () => chooseAutoLock(minutes) } satisfies Command)),
  ], [t, history, networkName, profileName, theme, currency, autoLock, updateDisplayPreferences])

  const checkUpdates = async () => {
    setChecking(true)
    try {
      if (!window.electronAPI?.updates) throw new Error(t('cmd_updates_desktop_only'))
      const result = await window.electronAPI.updates.check()
      if (!result.success) throw new Error(result.error || t('cmd_updates_failed'))
      if (result.updateInfo) setManualUpdateInfo(result.updateInfo)
      else toast.success(t('cmd_up_to_date'))
    } catch (error) { toast.error(error.message) }
    finally { setChecking(false) }
  }

  // How the app sits on this computer: start with it, and (macOS) the Dock while only the tray runs.
  const trayBridge = window.electronAPI?.tray
  const [traySettings, setTraySettings] = useState<{ openAtLogin: boolean; keepInDock: boolean; approvalPopup?: boolean; approvalPopupAvailable?: boolean; platform: string } | null>(null)
  useEffect(() => { void trayBridge?.getSettings().then(setTraySettings).catch(() => { /* not in the desktop app */ }) }, [trayBridge])
  const changeTray = (next: { openAtLogin?: boolean; keepInDock?: boolean; approvalPopup?: boolean }) => {
    if (!trayBridge) return
    setTraySettings(current => current && { ...current, ...next })
    void trayBridge.setSettings(next).then(setTraySettings).catch(error => toast.error(error?.message || t('settings_tray_failed')))
  }
  // Pause apps (electron/bridgeControl.ts): the switch reads "apps can reach", so on = not paused.
  const bridge = useBridgePaused()
  const changeAppsReach = (reach: boolean) => {
    void bridge.setPaused(!reach)
      .then(() => toast.success(reach ? t('bridgehot_resumed_toast') : t('bridgehot_paused_toast')))
      .catch(() => toast.error(t('bridgehot_change_failed')))
  }
  const appsReachRow: RowSpec[] = bridge.paused === null ? [] : [{ kind: 'control', id: 'apps-reach', title: t('bridgehot_apps_reach_title'),
    description: bridge.paused ? t('bridgehot_apps_reach_paused_hint') : t('bridgehot_apps_reach_hint'), text: ['apps pause paused resume connect bridge block stop browser sites security'], render: ({ titleId, hintId }) =>
      <Switch checked={!bridge.paused} onChange={event => changeAppsReach(event.target.checked)} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> }]

  // The shortcut that opens the tray menu from any app (electron/globalHotkey.ts). Off by default.
  const hotkeyBridge = window.electronAPI?.hotkey
  const [hotkey, setHotkey] = useState<HotkeyState | null>(null)
  useEffect(() => { void hotkeyBridge?.get().then(setHotkey).catch(() => { /* not in the desktop app */ }) }, [hotkeyBridge])
  const changeHotkey = (choice: HotkeyId) => {
    if (!hotkeyBridge) return
    void hotkeyBridge.set(choice).then(result => {
      setHotkey(result)
      if (!result.ok) toast.error(t('bridgehot_hotkey_taken'))
    }).catch(() => toast.error(t('bridgehot_change_failed')))
  }
  const hotkeyRow: RowSpec[] = hotkey ? [{ kind: 'control', id: 'menu-hotkey', title: t('bridgehot_hotkey_title'),
    description: hotkey.error === 'taken' ? t('bridgehot_hotkey_taken') : t('bridgehot_hotkey_hint'), text: ['shortcut hotkey keyboard keys global anywhere quick access menu tray menu bar'], render: ({ titleId, hintId }) =>
      <Select size="small" labelId={titleId} value={hotkey.choice} onChange={event => changeHotkey(event.target.value as HotkeyId)} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: CONTROL_WIDTH }}>
        {hotkey.choices.map(choice => <MenuItem key={choice.id} value={choice.id}>{choice.id === 'off' ? t('bridgehot_hotkey_off') : choice.label}</MenuItem>)}
      </Select> }] : []

  const computerSection: SectionSpec | null = traySettings || hotkey ? { id: 'computer', title: t('settings_section_this_computer'), rows: [
    ...(traySettings ? [{ kind: 'control' as const, id: 'open-at-login', title: t('settings_open_at_login_title'), description: t('settings_open_at_login_hint'), text: ['start login startup launch boot background tray menu bar'], render: ({ titleId, hintId }) =>
      <Switch checked={traySettings.openAtLogin} onChange={event => changeTray({ openAtLogin: event.target.checked })} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> }] : []),
    ...(traySettings?.platform === 'darwin' ? [{ kind: 'control' as const, id: 'keep-in-dock', title: t('settings_keep_in_dock_title'), description: t('settings_keep_in_dock_hint'), text: ['dock menu bar tray icon close background'], render: ({ titleId, hintId }: { titleId: string; hintId: string }) =>
      <Switch checked={traySettings.keepInDock} onChange={event => changeTray({ keepInDock: event.target.checked })} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> }] : []),
    // App requests in a popup by the menu bar / tray icon while the app is in the background (electron/approvalPanel.ts).
    ...(traySettings && typeof traySettings.approvalPopup === 'boolean' ? [{ kind: 'control' as const, id: 'approval-popup',
      title: traySettings.platform === 'darwin' ? t('settings_approval_popup_title_mac') : t('settings_approval_popup_title'),
      description: traySettings.approvalPopupAvailable === false ? t('settings_approval_popup_unavailable') : t('settings_approval_popup_hint'),
      text: ['popup pop-up approval approve request requests permission tray menu bar focus background window notification'], render: ({ titleId, hintId }: { titleId: string; hintId: string }) =>
      <Switch checked={traySettings.approvalPopup && traySettings.approvalPopupAvailable !== false} disabled={traySettings.approvalPopupAvailable === false} onChange={event => changeTray({ approvalPopup: event.target.checked })} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> }] : []),
    ...hotkeyRow,
  ] } : null

  // Most used first: how the app looks, then locking it, then the network and payments, then help.
  // `text` is what the filter searches: the row's own words plus English keywords.
  const sections: SectionSpec[] = [
    { id: 'general', title: t('settings_v2_section_general'), rows: [
      { kind: 'control', id: 'appearance', title: t('settings_v2_appearance_title'), description: t('settings_v2_appearance_hint'), text: ['appearance theme dark light mode system colour color'], render: ({ titleId, hintId }) =>
        <ToggleButtonGroup size="small" exclusive value={theme} onChange={(_, mode) => mode && updateDisplayPreferences({ theme: mode })} aria-labelledby={titleId} aria-describedby={hintId} sx={{
          width: CONTROL_WIDTH, p: 0.375, gap: 0.375, borderRadius: 2, bgcolor: tonal(0.06),
          '& .MuiToggleButton-root': { flex: 1, border: 0, borderRadius: '6px !important', px: 1.5, color: 'text.secondary', textTransform: 'none', '&:hover': { bgcolor: tonal(0.04) }, '&:focus-visible': { ...focusRing, outlineOffset: 0 } },
          '& .MuiToggleButton-root.Mui-selected': { bgcolor: 'background.paper', color: 'text.primary', fontWeight: 600, boxShadow: th => `0 1px 2px ${alpha(th.palette.common.black, 0.12)}`, '&:hover': { bgcolor: 'background.paper' } },
        }}>
          {/* Light, Dark and System as icons, named for screen readers and on hover. */}<ToggleButton value="light" aria-label={t('settings_v2_theme_light')} title={t('settings_v2_theme_light')}><SunnyOutlineIcon aria-hidden="true" sx={{ fontSize: 18 }} /></ToggleButton>
          <ToggleButton value="dark" aria-label={t('settings_v2_theme_dark')} title={t('settings_v2_theme_dark')}><MoonOutlineIcon aria-hidden="true" sx={{ fontSize: 18 }} /></ToggleButton>
          <ToggleButton value="system" aria-label={t('settings_v2_theme_system')} title={t('settings_v2_theme_system')}><DesktopOutlineIcon aria-hidden="true" sx={{ fontSize: 18 }} /></ToggleButton>
        </ToggleButtonGroup> },
      { kind: 'control', id: 'currency', title: t('settings_v2_currency_title'), description: t('settings_v2_currency_hint'), text: ['currency unit balance fiat usd eur gbp bsv satoshis sats money'], render: ({ titleId, hintId }) =>
        // Each currency with its mark (as BitcoinSV Wallet): BSV's coin, a gold S for satoshis, flags for fiat.
        <Select size="small" labelId={titleId} value={currency} onChange={event => updateDisplayPreferences({ currency: event.target.value })} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: CONTROL_WIDTH }}
          renderValue={code => <Stack direction="row" alignItems="center" gap={1.25} component="span"><CurrencyIcon code={code as string} size={20} /><span>{currencyName(code as string, i18n.language)}</span></Stack>}>
          {CURRENCIES.map(code => <MenuItem key={code} value={code} sx={{ gap: 1.5, py: 1 }}>
            <CurrencyIcon code={code} size={24} />
            <Box component="span" sx={{ flex: 1 }}>{currencyName(code, i18n.language)}</Box>
            <Box component="span" sx={{ color: 'text.secondary', typography: 'caption' }}>{code === 'SATS' ? 'sats' : code}</Box>
          </MenuItem>)}
        </Select> },
      { kind: 'control', id: 'language', title: t('settings_v2_language_title'), description: t('settings_v2_language_hint'), text: ['language translation locale', ...supportedLanguages.map(language => languageNames[language] || language)], render: ({ titleId, hintId }) =>
        <Select size="small" labelId={titleId} value={currentLanguage} onChange={event => setCurrentLanguage(event.target.value)} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: CONTROL_WIDTH }}>
          {supportedLanguages.map(language => <MenuItem key={language} value={language}>{languageNames[language] || language}</MenuItem>)}
        </Select> },
      { kind: 'control', id: 'notifications', title: t('notify_setting_label'), description: t('notify_setting_description'), text: ['notifications alerts notify payment request approval background'], render: ({ titleId, hintId }) =>
        <Switch checked={notificationsOn} onChange={event => {
          setNotificationsOn(event.target.checked)
          // Turning them on sends one now: the system asks then, while it's clear why, and you see what they look like.
          if (event.target.checked) { try { new Notification(t('notify_test_title'), { body: t('notify_test_body'), silent: true }) } catch { /* not supported here */ } }
        }} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> },
      ...(notificationsOn && window.electronAPI?.system && !/Linux/i.test(navigator.platform) ? [{ kind: 'control' as const, id: 'notifications-system', title: t('notify_missing_title'), description: t('notify_missing_hint'), text: ['notifications not showing blocked system settings permission allow'], render: () =>
        <Button size="small" onClick={() => void window.electronAPI?.system?.openSettings('notifications')} sx={{ whiteSpace: 'nowrap' }}>{t('notify_missing_open')}</Button> }] : []),
      // Payment sounds (utils/paymentSounds.ts): BSV Browser's tones when a payment goes out or arrives; the tray's mute silences them too.
      { kind: 'control', id: 'payment-sounds', title: t('settings_payment_sounds_title'), description: t('settings_payment_sounds_hint'), text: ['payment sounds sound audio tone chime beep volume quiet silent mute notifications received sent'], render: ({ titleId, hintId }) =>
        <Switch checked={paymentSoundsOn} onChange={event => setPaymentSoundsOn(event.target.checked)} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> },
    ] },
    { id: 'security', title: t('settings_section_security'), rows: [
      { kind: 'control', id: 'auto-lock', title: t('settings_auto_lock_title'), description: t('settings_auto_lock_hint'), text: ['auto-lock lock idle inactivity timeout away security'], render: ({ titleId, hintId }) =>
        <Select size="small" labelId={titleId} value={autoLock} onChange={event => chooseAutoLock(Number(event.target.value))} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: CONTROL_WIDTH }}>
          {AUTO_LOCK_OPTIONS.map(minutes => <MenuItem key={minutes} value={minutes}>{t(AUTO_LOCK_LABEL_KEYS[minutes])}</MenuItem>)}
        </Select> },
      { kind: 'control', id: 'lock-on-sleep', title: t(LOCK_ON_SLEEP_TITLE_KEY), description: t(LOCK_ON_SLEEP_HINT_KEY), text: ['lock sleep screen lock lid suspend security'], render: ({ titleId, hintId }) =>
        <LockOnSleepSwitch titleId={titleId} hintId={hintId} /> },
      ...(biometrics?.available ? [{ kind: 'control' as const, id: 'biometrics', title: bioName, description: biometrics.on ? t('sec_item_bio_on') : t('reauth_bio_row_off'), text: ['touch id windows hello fingerprint face biometrics unlock security'], render: biometricsSwitch }] : []),
      ...paymentSecurity.rows,
      { kind: 'control', id: 'lock-now', title: t('cmd_lock'), description: t('settings_v2_lock_now_hint'), text: ['lock now sign out log out close security'], render: ({ titleId, hintId }) =>
        <ShortcutTooltip shortcut="mod+L"><Button onClick={lockNow} aria-describedby={`${titleId} ${hintId}`} startIcon={<LockClosedOutlineIcon />} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{t('settings_v2_lock_now_button')}</Button></ShortcutTooltip> },
      ...appsReachRow,
      { kind: 'link', id: 'app-permissions', to: PERMISSIONS_PATH, title: t('prompts_all_permissions_title'), description: t('prompts_all_permissions_hint'), text: ['app permissions access apps sites revoke connected allowed grants security'] },
      { kind: 'link', id: 'blocked-apps', onClick: () => setBlockedOpen(true), title: t('prompts_blocked_apps_title'), description: t('prompts_blocked_apps_hint'), value: blockedApps.length ? String(blockedApps.length) : t('prompts_blocked_apps_none'), text: ['blocked apps block unblock deny sites refuse security'] },
    ] },
    ...(computerSection ? [computerSection] : []),
    { id: 'network', title: t('settings_section_network'), rows: [
      { kind: 'link', id: 'network', onClick: openNetwork, title: t('settings_v2_network_title'), description: t('settings_v2_network_hint'), value: networkName, shortcut: 'mod+shift+,', text: ['network mainnet testnet chain proxy services', networkName] },
      { kind: 'link', id: 'fees', to: FEES_PATH, title: t('fees_title'), description: t('settings_fees_hint'), text: ['fees fee rate transaction mining satoshis kb advanced'] },
      { kind: 'link', id: 'privacy', to: DIRECT_PAY_PATH, title: t('settings_v2_privacy_title'), description: t('settings_v2_privacy_hint'), text: ['privacy direct payments peer relay turn stun ip address local network sharing'] },
    ] },
    { id: 'help', title: t('palette_group_help'), rows: [
      { kind: 'control', id: 'welcome', title: t('first_run_settings_title'), description: t('first_run_settings_body'), text: ['welcome introduction intro help guide'], render: ({ hintId }) =>
        <Button onClick={openFirstRun} aria-describedby={hintId} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{t('first_run_settings_button')}</Button> },
      { kind: 'control', id: 'updates', title: t('settings_version_title', { version: appVersion }), description: t('settings_version_hint'), text: ['version update updates upgrade about release'], render: ({ titleId, hintId }) =>
        <Button onClick={() => void checkUpdates()} disabled={checking} aria-describedby={`${titleId} ${hintId}`} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{checking ? t('settings_v2_checking') : t('cmd_check_updates')}</Button> },
      ...(window.electronAPI?.githubStar ? [{ kind: 'control' as const, id: 'github-star', title: t('settings_star_title'), description: t('settings_star_hint'), text: ['star github support us like rate review feedback open source'], render: () =>
        <Button onClick={() => window.dispatchEvent(new CustomEvent(OPEN_STAR_EVENT))} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{t('star_action')}</Button> }] : []),
      { kind: 'control', id: 'feedback', title: feedback.title, description: feedback.prompt, text: ['feedback bug issue report suggestion problem github'], render: ({ hintId }) =>
        <Button onClick={() => window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK))} aria-describedby={hintId} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{feedback.title}</Button> },
      { kind: 'link', id: 'privacy-policy', to: '/privacy', title: t('settings_privacy_policy_title'), description: t('settings_privacy_policy_hint'), text: ['privacy policy data legal gdpr personal information'] },
      { kind: 'link', id: 'terms', to: '/usage', title: t('settings_terms_title'), description: t('settings_terms_hint'), text: ['terms of use conditions legal agreement licence license'] },
    ] },
  ]
  const filtering = query.trim().length > 0
  // The open wallet's own settings live on their own page (also reached from the sidebar's wallet
  // selector and the balance card): here, one row near the bottom, which wallet words also find.
  const walletPointer: SectionSpec = { id: 'wallet', title: t('home_title'), rows: [
    { kind: 'link', id: 'wallet-settings', to: WALLET_SETTINGS_PATH, title: t('wallet_settings_title'), description: t('wallet_settings_hint'), value: profileName, text: ['wallet profile backup back up recovery phrase seed shares private key password restore identifier identity key certificates trust certifiers message box inbox storage server sync permissions apps diagnosis troubleshoot check stuck remove delete reset data files export import'] },
  ] }
  const ordered = [...sections.slice(0, -1), walletPointer, sections[sections.length - 1]]
  const shown = ordered
    .map(section => ({ ...section, rows: filterSettings(section.rows.map(row => ({ ...row, text: [row.title, row.description, ...row.text] })), query) }))
    .filter(section => section.rows.length > 0)
  // Controls on the sub-pages (settingsIndex.ts), listed under the page's own matches.
  const deep = useSettingsSearch(query)
  const matchCount = shown.reduce((count, section) => count + section.rows.length, 0) + deep.length

  return <Box sx={{ maxWidth: 880 }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} gap={2} sx={{ mb: 3 }}>
      <Typography variant="h1">{t('a11y_page_settings')}</Typography>
      <TextField
        size="small" type="search" placeholder={t('settings_v2_search_placeholder')} value={query} onChange={event => setQuery(event.target.value)}
        inputRef={searchField.inputRef} inputProps={{ ...searchField.inputProps, 'aria-label': t('settings_v2_search_label'), 'aria-controls': 'settings-results' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }}
        sx={{ ...expandingSearchSx(300), alignSelf: { xs: 'flex-end', sm: 'center' } }}
      />
    </Stack>
    <Box role="status" sx={visuallyHidden}>{filtering ? t('settings_v2_results', { count: matchCount }) : ''}</Box>

    {/* How safe the wallet is: only while something is left to do, and hidden while filtering so results come first. */}
    {!filtering && overview.next !== null && <SecurityCheckup overview={overview} autoLock={autoLock} onTurnOnAutoLock={turnOnAutoLock} onShowAutoLock={focusAutoLock} biometricsSwitch={biometricsSwitch} />}

    <Box id="settings-results" ref={results}>
      {shown.map(section => <SettingsSection key={section.id} section={section} />)}
      <SettingsSearchResults results={deep} />
      {filtering && shown.length === 0 && deep.length === 0 && <Paper elevation={0} sx={{ borderRadius: 4, mb: 4 }}>
        <EmptyState compact headingComponent="h2" title={t('settings_v2_no_results_title', { query: query.trim() })} body={t('settings_v2_no_results_body')} action={{ label: t('settings_v2_clear_search'), onClick: () => { setQuery(''); searchField.inputRef.current?.focus() } }} />
      </Paper>}
    </Box>

    <BlockedAppsSheet open={blockedOpen} onClose={() => setBlockedOpen(false)} />
    {paymentSecurity.sheet}
    <ReauthSheet open={bioSheetOpen} onClose={() => setBioSheetOpen(false)} onConfirmed={biometricsOn}
      title={t('reauth_bio_on_title', { name: bioName })} description={t('reauth_bio_on_body', { name: bioName })}
      submit={password => window.electronAPI.vault.enableBiometrics(password)} submitLabel={t('sec_value_turn_on')}
      describeError={error => { const { key, seconds } = biometricsOnErrorKey(error); return t(key, { seconds, name: bioName }) }} />
  </Box>
}

/** One row of the checkup: its words, and where its fix is (a page, or a change made here). */
function checkupRow(check: SecurityCheck, ctx: { t: (key: string, options?: Record<string, unknown>) => string; age: string; autoLock: number; onTurnOnAutoLock: () => void; onShowAutoLock: () => void; biometricsSwitch: BiometricsSwitch }): RowSpec {
  const { t, age } = ctx
  const warn = (ok: boolean) => ok ? 'default' as const : 'warning' as const
  const countText = (prefix: string, count: number) => count === 0 ? t(`${prefix}_none`) : count === 1 ? t(`${prefix}_one`) : t(`${prefix}_many`, { count })
  switch (check.id) {
    case 'backup': return { kind: 'link', id: 'checkup-backup', to: BACKUP_PATH, text: [], title: t('sec_item_backup_title'),
      description: check.ok ? t('sec_backed_up_ago', { when: age }) : t('settings_v2_status_backup_body'),
      value: check.ok ? t('sec_value_done') : t('sec_value_back_up'), valueTone: warn(check.ok) }
    case 'backup-check': return { kind: 'link', id: 'checkup-backup-check', to: BACKUP_CHECK_PATH, text: [], title: t('sec_check_title'),
      description: check.ok ? t('sec_item_check_ok', { when: age }) : t('sec_item_check_due', { when: age }),
      value: check.ok ? t('sec_value_up_to_date') : t('sec_value_check_now'), valueTone: warn(check.ok) }
    case 'auto-lock': return { kind: 'link', id: 'checkup-auto-lock', onClick: check.ok ? ctx.onShowAutoLock : ctx.onTurnOnAutoLock, text: [], title: t('settings_auto_lock_title'),
      description: check.ok ? t('sec_item_lock_on') : t('settings_v2_status_auto_lock_body'),
      value: check.ok ? t(AUTO_LOCK_LABEL_KEYS[ctx.autoLock] || 'sec_value_on') : t('sec_value_turn_on'), valueTone: warn(check.ok) }
    case 'stale-spending': return { kind: 'link', id: 'checkup-stale', to: appsReviewPath('stale'), text: [], title: t('sec_item_stale_title'),
      description: countText('sec_item_stale', check.count ?? 0), value: check.ok ? t('sec_value_done') : t('sec_value_review'), valueTone: warn(check.ok) }
    case 'identity-apps': return { kind: 'link', id: 'checkup-identity', to: appsReviewPath('identity'), text: [], title: t('sec_item_identity_title'),
      description: countText('sec_item_identity', check.count ?? 0), value: check.ok ? t('sec_value_none') : t('sec_value_review') }
    case 'biometrics': {
      const platform = biometricPlatform()
      return { kind: 'control', id: 'checkup-biometrics', text: [], title: t(`sec_item_bio_${platform}`),
        description: check.ok ? t('sec_item_bio_on') : t('reauth_bio_row_off'),
        render: ctx.biometricsSwitch }
    }
  }
}

/**
 * The security checkup at the top of Settings: how many items are done, the one thing to do
 * next in a sentence, then each item as a row with its status on the right and its fix one press
 * away.
 */
type BiometricsSwitch = (ids: { titleId: string; hintId: string }) => JSX.Element

function SecurityCheckup({ overview, autoLock, onTurnOnAutoLock, onShowAutoLock, biometricsSwitch }: { overview: SecurityOverview; autoLock: number; onTurnOnAutoLock: () => void; onShowAutoLock: () => void; biometricsSwitch: BiometricsSwitch }) {
  const { t, i18n } = useTranslation()
  const age = overview.backedUpAt ? formatBackupAge(overview.backedUpAt, new Date(), i18n.language) : ''
  const left = overview.total - overview.done
  const statusTitle = overview.next === null ? t('settings_v2_status_done') : left === 1 ? t('settings_v2_status_one') : t('settings_v2_status_many', { count: left })
  const statusBody = overview.next === 'backup' ? t('settings_v2_status_backup_body')
    : overview.next === 'backup-check' ? t('sec_status_check_body')
    : overview.next === 'auto-lock' ? t('settings_v2_status_auto_lock_body')
    : overview.next === 'stale-spending' ? t('sec_status_stale_body')
    : t('sec_status_done_body')
  const rows = overview.checks.map(check => checkupRow(check, { t, age, autoLock, onTurnOnAutoLock, onShowAutoLock, biometricsSwitch }))
  const allDone = overview.next === null
  const StatusIcon = allDone ? ShieldCheckmarkOutlineIcon : WarningOutlineIcon
  // The status as a header card: a tinted panel in the status colour (the icon in its own circle, level
  // with the title and its line, not the bar under them; what to
  // do next, and a bar of steps showing how far along), with the checkup's rows in the card below it.
  const tone = (theme: Theme) => allDone ? theme.tokens.success : theme.tokens.warning
  return <Box component="section" aria-labelledby="security-checkup-heading">
    <Typography id="security-checkup-heading" component="h2" variant="subtitle1" sx={{ fontWeight: 500, mb: 1, px: 0.5 }}>{t('sec_overview_title')}</Typography>
    <Stack direction="row" gap={2} alignItems="flex-start" sx={{ mb: 1.5, p: { xs: 2, sm: 2.5 }, borderRadius: 4, bgcolor: theme => alpha(tone(theme), theme.palette.mode === 'dark' ? 0.14 : 0.1) }}>
      <Box aria-hidden="true" sx={{ width: 44, height: 44, flexShrink: 0, mt: '1px', borderRadius: '50%', display: 'grid', placeItems: 'center', color: tone, bgcolor: theme => alpha(tone(theme), theme.palette.mode === 'dark' ? 0.2 : 0.14) }}>
        <StatusIcon sx={{ fontSize: 24 }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="subtitle1" component="p" sx={{ fontWeight: 600, lineHeight: 1.3 }}>{statusTitle}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, textWrap: 'pretty' }}>{statusBody}</Typography>
        <Stack direction="row" alignItems="center" gap={1.5} sx={{ mt: 1.5 }}>
          <Stack direction="row" gap={0.5} aria-hidden="true" sx={{ flex: 1, maxWidth: 240 }}>
            {Array.from({ length: overview.total }, (_, index) => <Box key={index} sx={{ flex: 1, height: 6, borderRadius: 3,
              bgcolor: theme => index < overview.done ? tone(theme) : alpha(theme.palette.text.primary, theme.palette.mode === 'dark' ? 0.16 : 0.1) }} />)}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{t('sec_overview_progress', { done: overview.done, total: overview.total })}</Typography>
        </Stack>
      </Box>
    </Stack>
    <SettingsSection section={{ id: 'security-checkup', rows }} />
  </Box>
}
