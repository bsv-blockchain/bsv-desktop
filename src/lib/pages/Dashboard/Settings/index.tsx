/**
 * Settings: how BSV Browser works on this device, for every wallet on it (after macOS settings
 * and 1Password: grouped rows, most used first). What belongs to the open wallet (backup,
 * identity, message box, storage, permissions) is on Wallet settings, one row away at the top.
 * Every row reads label and description on the left, its control or destination on the right.
 * A filter field finds any setting by name or keyword ("/" focuses it, Down moves into the
 * results), and every preference is also in the ⌘K palette.
 */
import { useContext, useEffect, useRef, useState } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Box, Button, InputAdornment, MenuItem, Paper, Select, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'
import { UserContext } from '../../../UserContext'
import { useLanguage, languageNames } from '../../../i18n/LanguageContext'
import { EmptyState } from '../../../components/art/EmptyState'
import { openFirstRun } from '../../../components/firstRun/firstRunStore'
import { AUTO_LOCK_CHANGED_EVENT, AUTO_LOCK_LABEL_KEYS, AUTO_LOCK_OPTIONS, LOCK_WALLET_EVENT, readAutoLockMinutes, writeAutoLockMinutes } from '../../../components/shell/autoLock'
import { CashOutlineIcon, ChevronForwardIcon, DesktopOutlineIcon, GlobeOutlineIcon, LockClosedOutlineIcon, MoonOutlineIcon, SearchIcon, SunnyOutlineIcon, SwapHorizontalOutlineIcon, WalletOutlineIcon } from '../../../components/icons'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { ShortcutTooltip } from '../../../components/shell/Kbd'
import { pageSearchSx, useSearchField } from '../useSearchField'
import WalletAvatar from '../../../components/WalletAvatar'
import { CurrencyIcon, currencyName } from '../../../components/CurrencyIcon'
import { filterSettings } from './settingsHub'
import { focusRing, rowHover, rowPressed, SettingsSection, tonal, TONAL_BUTTON_SX, type SectionSpec } from './settingsRows'

const networks = { main: 'Mainnet', test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }
const CURRENCIES = ['BSV', 'SATS', 'USD', 'EUR', 'GBP'] as const
/** A currency's name in the reader's language: BSV and satoshis by name, fiat as the system names it ("US Dollar", "Euro"). */

const WALLET_SETTINGS_PATH = '/dashboard/wallet-settings'
/** The device part of the advanced page: fees and direct payments, each opened at its section. */
const FEES_PATH = '/dashboard/settings/advanced#fee-settings-heading'
const DIRECT_PAY_PATH = '/dashboard/settings/advanced#direct-payments'

/** Every control on the right of a row has the same width, so the column lines up. */
const CONTROL_WIDTH = 272

export default function Settings() {
  const { chain, settings, updateDisplayPreferences, activeProfile } = useContext(WalletContext)
  const { appVersion, setManualUpdateInfo } = useContext(UserContext)
  const { currentLanguage, setCurrentLanguage, supportedLanguages } = useLanguage()
  const { t, i18n } = useTranslation()
  const [checking, setChecking] = useState(false)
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
  const chooseAutoLock = (minutes: number) => { writeAutoLockMinutes(minutes); setAutoLock(readAutoLockMinutes()) }
  useEffect(() => {
    const sync = () => setAutoLock(readAutoLockMinutes())
    window.addEventListener(AUTO_LOCK_CHANGED_EVENT, sync)
    return () => window.removeEventListener(AUTO_LOCK_CHANGED_EVENT, sync)
  }, [])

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
    ] },
    { id: 'security', title: t('settings_section_security'), rows: [
      { kind: 'control', id: 'auto-lock', title: t('settings_auto_lock_title'), description: t('settings_auto_lock_hint'), text: ['auto-lock lock idle inactivity timeout away security'], render: ({ titleId, hintId }) =>
        <Select size="small" labelId={titleId} value={autoLock} onChange={event => chooseAutoLock(Number(event.target.value))} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: CONTROL_WIDTH }}>
          {AUTO_LOCK_OPTIONS.map(minutes => <MenuItem key={minutes} value={minutes}>{t(AUTO_LOCK_LABEL_KEYS[minutes])}</MenuItem>)}
        </Select> },
      { kind: 'control', id: 'lock-now', title: t('cmd_lock'), description: t('settings_v2_lock_now_hint'), text: ['lock now sign out log out close security'], render: ({ titleId, hintId }) =>
        <ShortcutTooltip shortcut="mod+L"><Button onClick={lockNow} aria-describedby={`${titleId} ${hintId}`} startIcon={<LockClosedOutlineIcon />} sx={{ ...TONAL_BUTTON_SX, width: CONTROL_WIDTH }}>{t('settings_v2_lock_now_button')}</Button></ShortcutTooltip> },
    ] },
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
    ] },
  ]
  const filtering = query.trim().length > 0
  // The open wallet's own settings live on their own page (also reached from the sidebar's wallet
  // selector and the balance card): here, one row near the bottom, which wallet words also find.
  const walletPointer: SectionSpec = { id: 'wallet', title: t('home_title'), rows: [
    { kind: 'link', id: 'wallet-settings', to: WALLET_SETTINGS_PATH, title: t('wallet_settings_title'), description: t('wallet_settings_hint'), value: profileName, text: ['wallet profile backup back up recovery phrase seed shares private key password restore identity key certificates trust certifiers message box inbox storage server sync permissions apps diagnosis troubleshoot check stuck remove delete reset data files export import'] },
  ] }
  const ordered = [...sections.slice(0, -1), walletPointer, sections[sections.length - 1]]
  const shown = ordered
    .map(section => ({ ...section, rows: filterSettings(section.rows.map(row => ({ ...row, text: [row.title, row.description, ...row.text] })), query) }))
    .filter(section => section.rows.length > 0)
  const matchCount = shown.reduce((count, section) => count + section.rows.length, 0)

  return <Box sx={{ maxWidth: 880 }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} gap={2} sx={{ mb: 3 }}>
      <Typography variant="h1">{t('a11y_page_settings')}</Typography>
      <TextField
        size="small" type="search" placeholder={t('settings_v2_search_placeholder')} value={query} onChange={event => setQuery(event.target.value)}
        inputRef={searchField.inputRef} inputProps={{ ...searchField.inputProps, 'aria-label': t('settings_v2_search_label'), 'aria-controls': 'settings-results' }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }}
        sx={{ ...pageSearchSx, width: { xs: '100%', sm: 300 } }}
      />
    </Stack>
    <Box role="status" sx={visuallyHidden}>{filtering ? t('settings_v2_results', { count: matchCount }) : ''}</Box>


    <Box id="settings-results" ref={results}>
      {shown.map(section => <SettingsSection key={section.id} section={section} />)}
      {filtering && shown.length === 0 && <Paper elevation={0} sx={{ borderRadius: 4, mb: 4 }}>
        <EmptyState compact headingComponent="h2" title={t('settings_v2_no_results_title', { query: query.trim() })} body={t('settings_v2_no_results_body')} action={{ label: t('settings_v2_clear_search'), onClick: () => { setQuery(''); searchField.inputRef.current?.focus() } }} />
      </Paper>}
    </Box>
  </Box>
}
