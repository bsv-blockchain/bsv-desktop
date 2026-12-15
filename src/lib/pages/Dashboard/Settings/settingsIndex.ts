/**
 * Every control on the Settings sub-pages, so the Settings search (and the ⌘K palette) can find
 * one by name and jump straight to it, after 1Password's settings search: type "stun" and land on
 * the STUN servers field under Settings › Fees and direct payments.
 *
 * The main Settings page searches its own rows (settingsHub.filterSettings); this index covers
 * what sits one page deeper. Titles and hints are the translation keys the pages already show;
 * each entry has its own `setsearch_kw_<id>` key of space-separated synonyms in the reader's
 * language, with the English ones in every language too, so English words always find a setting.
 *
 * Each entry names the control's DOM id (or `data-settings-anchor`) on its page. Pages run
 * `useFocusTarget()`, which reads `?focus=<anchor>` (or `#anchor`), scrolls the control into view,
 * focuses it and pulses a focus ring. `label` finds a control by its visible label inside the
 * anchor (for components that don't carry ids of their own); `fallback` is where to land when the
 * control isn't on screen (a button shown only in some states). Network settings is a sheet, not a
 * page: its entries open it with `openNetworkSettings(anchor)`.
 *
 * No React, so it is tested directly (test/settingsSearch.test.ts).
 */
import { normalizeSettingsText } from './settingsHub'

/** The pages (and the one sheet) the index points into, each with its breadcrumb. */
export type SettingsPageId = 'device-advanced' | 'network' | 'wallet' | 'wallet-advanced' | 'backup' | 'wallet-data'

export const SETTINGS_PAGES: Record<SettingsPageId, { path: string; crumbs: string[] }> = {
  'device-advanced': { path: '/dashboard/settings/advanced', crumbs: ['a11y_page_settings', 'settings_payments_title'] },
  network: { path: '/dashboard/settings', crumbs: ['a11y_page_settings', 'settings_v2_network_title'] },
  wallet: { path: '/dashboard/wallet-settings', crumbs: ['wallet_settings_title'] },
  'wallet-advanced': { path: '/dashboard/wallet-settings/advanced', crumbs: ['wallet_settings_title', 'wallet_settings_advanced_title'] },
  backup: { path: '/dashboard/settings/backup', crumbs: ['wallet_settings_title', 'greeter_backup_title'] },
  'wallet-data': { path: '/recovery/wallet-data', crumbs: ['wallet_settings_title', 'settings_v2_wallet_data_title'] },
}

/**
 * When a setting is there at all:
 *   desktop        needs the desktop app's bridge (fees, the connection proxy)
 *   local-storage  the wallet keeps its data on this computer (fees are the server's otherwise)
 *   mnemonic       a recovery-phrase wallet (phrase, backup check, shares)
 *   direct-key     a wallet opened from a private key
 *   legacy-login   phone/password and older phrase wallets (password and recovery key)
 */
export type SettingRequirement = 'desktop' | 'local-storage' | 'mnemonic' | 'direct-key' | 'legacy-login'

export interface SettingsIndexEntry {
  /** stable; its keywords are `setsearch_kw_<id with - as _>` */
  id: string
  titleKey: string
  hintKey?: string
  keywordsKey: string
  page: SettingsPageId
  /** the route the control is on */
  path: string
  /** the control's id (or data-settings-anchor) on that page */
  anchor: string
  /** a group within the page, added to the breadcrumb ("App permissions") */
  groupKey?: string
  /** find the control inside the anchor by this visible label (a translation key) */
  label?: string
  /** where to land when the control isn't shown */
  fallback?: string
  when?: SettingRequirement[]
  /** only on these networks */
  chains?: string[]
  /** the page source that renders the anchor, relative to src/lib (tests check it's there) */
  source: string
}

type Spec = Omit<SettingsIndexEntry, 'keywordsKey' | 'path'>
const entry = (spec: Spec): SettingsIndexEntry => ({ ...spec, keywordsKey: `setsearch_kw_${spec.id.replace(/-/g, '_')}`, path: SETTINGS_PAGES[spec.page].path })

const ADVANCED = 'pages/Dashboard/Settings/AdvancedSettings.tsx'
const FEES = 'pages/Dashboard/Settings/FeeSettings.tsx'
const NETWORK = 'components/NetworkSettingsDialog.tsx'
const WALLET = 'pages/Dashboard/WalletSettings/index.tsx'
const BACKUP = 'pages/Dashboard/Security/index.tsx'
const WALLET_DATA = 'pages/WalletData/index.tsx'

const directPay = (id: string, titleKey: string, hintKey?: string) =>
  entry({ id: `directpay-${id}`, titleKey, hintKey, page: 'device-advanced', anchor: 'direct-payments', label: titleKey, groupKey: 'directpay_title', source: ADVANCED })
const network = (id: string, hintKey?: string, extra: Partial<Spec> = {}) =>
  entry({ id: `network-${id}`, titleKey: `setsearch_net_${id.replace(/-/g, '_')}`, hintKey, page: 'network', anchor: `network-${id}`, groupKey: 'setsearch_net_services', source: NETWORK, ...extra })
/** App permission defaults: one switch each, ids after their config key. */
const permission = (id: string, config: string, titleKey: string, groupHeading: string) =>
  entry({ id: `perm-${id}`, titleKey, hintKey: groupHeading, page: 'wallet-advanced', anchor: `perm-${config}`, groupKey: 'permissions_section_title', source: ADVANCED })

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  // Settings › Fees and direct payments
  entry({ id: 'fee-rate', titleKey: 'fees_rate_label', hintKey: 'fees_units', page: 'device-advanced', anchor: 'fee-rate', fallback: 'fee-settings-heading', groupKey: 'fees_title', when: ['desktop', 'local-storage'], source: FEES }),
  entry({ id: 'fee-reset', titleKey: 'fees_reset', page: 'device-advanced', anchor: 'fee-reset', fallback: 'fee-settings-heading', groupKey: 'fees_title', when: ['desktop', 'local-storage'], source: FEES }),
  directPay('receive', 'directpay_receive_label'),
  directPay('local', 'directpay_local_label'),
  directPay('signaling', 'directpay_signaling_label'),
  directPay('relay', 'directpay_relay_url_label', 'directpay_relay_url_helper'),
  directPay('stun', 'directpay_stun_label'),
  directPay('turn', 'directpay_turn_title'),

  // Settings › BSV network (a sheet)
  network('arcade-url', 'setsearch_net_services_hint'),
  network('chaintracks-url', 'setsearch_net_chaintracks_hint'),
  network('explorer-url', 'setsearch_net_services_hint'),
  network('use-message-box'),
  network('message-box-url'),
  network('mandala-url'),
  network('mandala-key'),
  network('storage-url', 'setsearch_net_storage_hint'),
  network('restore-defaults'),
  network('proxy', 'setsearch_net_proxy_hint', { groupKey: 'setsearch_net_proxy_group', when: ['desktop'] }),
  network('proxy-url', undefined, { groupKey: 'setsearch_net_proxy_group', when: ['desktop'] }),

  // Wallet settings
  entry({ id: 'wallet-rename', titleKey: 'wallet_rename_label', page: 'wallet', anchor: 'wallet-rename', source: WALLET }),
  entry({ id: 'wallet-switch-profile', titleKey: 'wallet_settings_switch_profile', page: 'wallet', anchor: 'wallet-switch-profile', source: WALLET }),
  entry({ id: 'wallet-color', titleKey: 'profx_color_title', hintKey: 'profx_color_hint', page: 'wallet', anchor: 'wallet-color', source: WALLET }),
  entry({ id: 'wallet-identity', titleKey: 'settings_v2_identity_title', hintKey: 'settings_v2_identity_hint', page: 'wallet', anchor: 'wallet-settings-rows', label: 'settings_v2_identity_title', source: WALLET }),
  entry({ id: 'wallet-trust', titleKey: 'settings_v2_trust_title', hintKey: 'settings_v2_trust_hint', page: 'wallet', anchor: 'wallet-settings-rows', label: 'settings_v2_trust_title', source: WALLET }),
  entry({ id: 'wallet-remove', titleKey: 'settings_v2_remove_title', hintKey: 'settings_v2_remove_hint', page: 'wallet', anchor: 'wallet-settings-rows', label: 'settings_v2_remove_title', source: WALLET }),

  // Wallet settings › Advanced wallet settings
  entry({ id: 'message-box', titleKey: 'msgbox_title', hintKey: 'wallet_settings_message_box_hint', page: 'wallet-advanced', anchor: 'message-box', source: ADVANCED }),
  entry({ id: 'message-box-findable', titleKey: 'msgbox_anoint_button', hintKey: 'msgbox_not_anointed_short', page: 'wallet-advanced', anchor: 'message-box', label: 'msgbox_anoint_button', groupKey: 'msgbox_title', source: ADVANCED }),
  entry({ id: 'backup-storage-add', titleKey: 'backup_storage_add_button', hintKey: 'wallet_settings_backup_storage_hint', page: 'wallet-advanced', anchor: 'backup-storage-add', fallback: 'backup-storage-heading', groupKey: 'backup_storage_section_title', source: ADVANCED }),
  entry({ id: 'backup-storage-sync', titleKey: 'backup_storage_sync_button', page: 'wallet-advanced', anchor: 'backup-storage-sync', fallback: 'backup-storage-heading', groupKey: 'backup_storage_section_title', source: ADVANCED }),
  permission('signing', 'seekProtocolPermissionsForSigning', 'permissions_protocol_signing', 'permissions_protocol_heading'),
  permission('encrypting', 'seekProtocolPermissionsForEncrypting', 'permissions_protocol_encryption', 'permissions_protocol_heading'),
  permission('hmac', 'seekProtocolPermissionsForHMAC', 'permissions_protocol_hmac', 'permissions_protocol_heading'),
  permission('public-key', 'seekPermissionsForPublicKeyRevelation', 'permissions_identity_public_key', 'permissions_identity_heading'),
  permission('identity-key', 'seekPermissionsForIdentityKeyRevelation', 'permissions_identity_key', 'permissions_identity_heading'),
  permission('key-linkage', 'seekPermissionsForCounterpartyKeyLinkageRevelation', 'permissions_identity_linkage_counterparty', 'permissions_identity_heading'),
  permission('key-linkage-specific', 'seekPermissionsForSpecificKeyLinkageRevelation', 'permissions_identity_linkage_specific', 'permissions_identity_heading'),
  permission('identity-lookup', 'seekPermissionsForIdentityResolution', 'permissions_identity_resolution', 'permissions_identity_heading'),
  permission('basket-insert', 'seekBasketInsertionPermissions', 'permissions_basket_insertion', 'permissions_basket_heading'),
  permission('basket-list', 'seekBasketListingPermissions', 'permissions_basket_listing', 'permissions_basket_heading'),
  permission('basket-remove', 'seekBasketRemovalPermissions', 'permissions_basket_removal', 'permissions_basket_heading'),
  permission('cert-acquire', 'seekCertificateAcquisitionPermissions', 'permissions_certificate_acquisition', 'permissions_certificate_heading'),
  permission('cert-reveal', 'seekCertificateDisclosurePermissions', 'permissions_certificate_disclosure', 'permissions_certificate_heading'),
  permission('cert-relinquish', 'seekCertificateRelinquishmentPermissions', 'permissions_certificate_relinquishment', 'permissions_certificate_heading'),
  permission('cert-list', 'seekCertificateListingPermissions', 'permissions_certificate_listing', 'permissions_certificate_heading'),
  permission('label-apply', 'seekPermissionWhenApplyingActionLabels', 'permissions_action_label_apply', 'permissions_action_heading'),
  permission('label-list', 'seekPermissionWhenListingActionsByLabel', 'permissions_action_label_listing', 'permissions_action_heading'),
  permission('grouped', 'seekGroupedPermission', 'permissions_general_grouped', 'permissions_general_heading'),
  permission('spending', 'seekSpendingPermissions', 'permissions_general_spending', 'permissions_general_heading'),
  permission('privileged', 'differentiatePrivilegedOperations', 'permissions_general_privileged', 'permissions_general_heading'),
  entry({ id: 'wallet-diagnosis', titleKey: 'wallet_diagnosis_title', hintKey: 'wallet_settings_diagnosis_hint', page: 'wallet-advanced', anchor: 'wallet-diagnosis-heading', source: 'pages/Dashboard/Settings/WalletDiagnosis.tsx' }),
  entry({ id: 'dev-skip-check', titleKey: 'dev_skip_backup_check_title', hintKey: 'dev_skip_backup_check_hint', page: 'wallet-advanced', anchor: 'dev-skip-check', groupKey: 'dev_settings_title', source: 'pages/Dashboard/Settings/DeveloperSettings.tsx' }),

  // Wallet settings › Back up your wallet
  entry({ id: 'backup-show-phrase', titleKey: 'sec2_show_phrase', hintKey: 'sec2_private_hint', page: 'backup', anchor: 'backup-reveal', fallback: 'backup-phrase-heading', when: ['mnemonic'], source: BACKUP }),
  entry({ id: 'backup-show-key', titleKey: 'sec2_show_key', hintKey: 'sec2_private_hint', page: 'backup', anchor: 'backup-reveal', fallback: 'backup-phrase-heading', when: ['direct-key'], source: BACKUP }),
  entry({ id: 'backup-check', titleKey: 'sec_check_title', hintKey: 'sec_check_body', page: 'backup', anchor: 'backup-check-heading', when: ['mnemonic'], source: 'pages/Dashboard/Security/BackupCheck.tsx' }),
  entry({ id: 'backup-shares', titleKey: 'greeter_create_shares', page: 'backup', anchor: 'backup-create-shares', fallback: 'backup-shares-heading', groupKey: 'greeter_backup_shares', when: ['mnemonic'], source: BACKUP }),
  entry({ id: 'password-change', titleKey: 'settings_password_title', hintKey: 'settings_password_description', page: 'backup', anchor: 'password-new', when: ['legacy-login'], source: 'pages/Dashboard/Settings/Password/index.tsx' }),
  entry({ id: 'password-forgot', titleKey: 'settings_password_forgot', page: 'backup', anchor: 'password-forgot', groupKey: 'settings_password_title', when: ['legacy-login'], source: 'pages/Dashboard/Settings/Password/index.tsx' }),
  entry({ id: 'recovery-key-view', titleKey: 'settings_recovery_key_view_button', hintKey: 'settings_recovery_key_description', page: 'backup', anchor: 'recovery-key-view', groupKey: 'settings_recovery_key_title', when: ['legacy-login'], source: 'pages/Dashboard/Settings/RecoveryKey/index.tsx' }),
  entry({ id: 'recovery-key-change', titleKey: 'settings_recovery_key_change_button', page: 'backup', anchor: 'recovery-key-change', groupKey: 'settings_recovery_key_title', when: ['legacy-login'], source: 'pages/Dashboard/Settings/RecoveryKey/index.tsx' }),

  // Wallet settings › Wallet data files
  entry({ id: 'wallet-data-save', titleKey: 'setsearch_wd_save_title', hintKey: 'setsearch_wd_save_hint', page: 'wallet-data', anchor: 'wallet-data-save-passphrase', source: WALLET_DATA }),
  entry({ id: 'wallet-data-open', titleKey: 'setsearch_wd_open_title', hintKey: 'setsearch_wd_open_hint', page: 'wallet-data', anchor: 'wallet-data-open-passphrase', source: WALLET_DATA }),
]

/** What decides whether a setting is there: the open wallet and this computer. */
export interface SettingsSearchContext {
  loginType?: string
  /** the wallet's data is on a storage server */
  remoteStorage?: boolean
  /** running in the desktop app (window.electronAPI); unknown counts as yes */
  desktop?: boolean
  chain?: string
}

export function settingAvailable(item: SettingsIndexEntry, context: SettingsSearchContext): boolean {
  if (item.chains && !(context.chain && item.chains.includes(context.chain))) return false
  return (item.when || []).every(requirement => {
    switch (requirement) {
      case 'desktop': return context.desktop !== false
      case 'local-storage': return context.remoteStorage !== true
      case 'mnemonic': return context.loginType === 'mnemonic'
      case 'direct-key': return context.loginType === 'direct-key'
      case 'legacy-login': return !!context.loginType && context.loginType !== 'mnemonic' && context.loginType !== 'direct-key'
    }
  })
}

export type Translate = (key: string, options?: Record<string, unknown>) => string

export interface SettingsSearchResult {
  entry: SettingsIndexEntry
  title: string
  hint?: string
  /** "Wallet settings", "Advanced wallet settings", "App permissions" */
  breadcrumb: string[]
  /** where it goes: the page with ?focus=<anchor>, or null for the network sheet */
  href: string | null
  /** higher is better: 4 title starts with the query, 3 title words, 2 keywords, 1 hint */
  score: number
}

/** The link that opens a setting's page focused on it. */
export function settingHref(item: SettingsIndexEntry): string | null {
  if (item.page === 'network') return null
  const params = new URLSearchParams({ focus: item.anchor })
  if (item.label) params.set('label', item.label)
  return `${item.path}?${params.toString()}`
}

export function settingBreadcrumb(item: SettingsIndexEntry, t: Translate): string[] {
  return [...SETTINGS_PAGES[item.page].crumbs, ...(item.groupKey ? [item.groupKey] : [])].map(key => t(key))
}

/** How well one typed word matches: 3 starts a title word, 2 starts a keyword, 1 anywhere in the text (hint included). */
function wordTier(word: string, titleWords: string[], keywordWords: string[], everything: string): number {
  if (titleWords.some(w => w.startsWith(word))) return 3
  if (keywordWords.some(w => w.startsWith(word))) return 2
  return everything.includes(word) ? 1 : 0
}

const words = (text: string) => normalizeSettingsText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * The settings that answer the query, best first: every word typed must match the setting's
 * title, keywords or hint (accents and case ignored). A title that starts with the whole query
 * ranks first, then titles holding every word, then keywords, then hints; ties keep the index
 * order. In another language the English title counts as a keyword, so English always works.
 */
export function searchSettings(query: string, t: Translate, context: SettingsSearchContext = {}, index: readonly SettingsIndexEntry[] = SETTINGS_INDEX): SettingsSearchResult[] {
  const q = normalizeSettingsText(query)
  const typed = words(query)
  if (!typed.length) return []
  const english = (key: string) => { const text = t(key, { lng: 'en' }); return text === key ? '' : text }
  const results: SettingsSearchResult[] = []
  index.forEach((item, position) => {
    if (!settingAvailable(item, context)) return
    const title = t(item.titleKey)
    const hint = item.hintKey ? t(item.hintKey) : undefined
    const keywordsText = t(item.keywordsKey)
    const keywords = [keywordsText === item.keywordsKey ? '' : keywordsText, english(item.titleKey)].join(' ')
    const titleWords = words(title)
    const keywordWords = words(keywords)
    const everything = normalizeSettingsText([title, keywords, hint || ''].join(' '))
    const tiers = typed.map(word => wordTier(word, titleWords, keywordWords, everything))
    if (tiers.some(tier => tier === 0)) return
    const score = normalizeSettingsText(title).startsWith(q) ? 4 : Math.min(...tiers)
    results.push({ entry: item, title, hint, breadcrumb: settingBreadcrumb(item, t), href: settingHref(item), score: score * 1000 + tiers.reduce((a, b) => a + b, 0) * 10 - position / 1000 })
  })
  return results.sort((a, b) => b.score - a.score).map(result => ({ ...result, score: Math.floor(result.score / 1000) }))
}

/** The index entry behind an anchor, for where to land when its control isn't shown. */
export function settingByAnchor(anchor: string): SettingsIndexEntry | undefined {
  return SETTINGS_INDEX.find(item => item.anchor === anchor)
}
