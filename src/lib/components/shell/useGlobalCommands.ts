/**
 * The palette's global commands: pages, settings subpages, Pay and Get paid, network,
 * appearance, help, and Open for each connected app. Registered by CommandPalette for as long
 * as the dashboard is mounted. Lock wallet and Wallet profiles are registered by the menu
 * (navigation/Menu.tsx), which owns those actions.
 *
 * Safety: nothing here approves a payment or grants a permission. "Pay" opens the Payments
 * page; the payment itself still needs its own confirmation.
 */
import { useContext, useEffect, useRef } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { useTour } from '../tour/TourContext'
import { openFirstRun } from '../firstRun/firstRunStore'
import { openUrl } from '../../utils/openUrl'
import { toast } from '../../utils/toast'
import { registerCommands, type Command } from './commands'
import { SHOW_SHORTCUTS_EVENT } from './shortcuts'
import { ChatbubbleOutlineIcon, AppsOutlineIcon, CloudUploadOutlineIcon, DiamondOutlineIcon, DesktopOutlineIcon, DownloadOutlineIcon, GlobeOutlineIcon, HelpCircleOutlineIcon, IdCardOutlineIcon, InformationCircleOutlineIcon, MoonOutlineIcon, OpenOutlineIcon, OptionsOutlineIcon, PeopleOutlineIcon, TimeOutlineIcon, SettingsOutlineIcon, ShieldCheckmarkOutlineIcon, SunnyOutlineIcon, SwapHorizontalOutlineIcon, GridOutlineIcon, MedkitOutlineIcon, WalletOutlineIcon, PersonAddOutlineIcon } from '../icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../icons/moneyArrows'

const CHAIN_NAMES: Record<string, string> = { main: 'Mainnet', test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }
/** Connected apps listed in the palette, most recent first. */
const MAX_APPS = 12

export function useGlobalCommands({ onTroubleshoot }: { onTroubleshoot: () => void }): void {
  const { t } = useTranslation()
  const history = useHistory()
  const tour = useTour()
  const { chain, settings, updateDisplayPreferences, recentApps } = useContext(WalletContext)
  const { setManualUpdateInfo } = useContext(UserContext)
  // Commands run later than they're built: read the latest callbacks through refs.
  const live = useRef({ tour, updateDisplayPreferences, setManualUpdateInfo, onTroubleshoot })
  live.current = { tour, updateDisplayPreferences, setManualUpdateInfo, onTroubleshoot }
  const theme: string = settings?.theme?.mode || 'system'

  useEffect(() => {
    const go = (path: string) => () => {
      const here = history.location.pathname + history.location.search
      if (here !== path) history.push(path)
    }
    const settingsName = t('a11y_page_settings')
    const walletSettingsName = t('wallet_settings_title')
    const commands: Command[] = [
      { id: 'go.wallet', section: 'navigate', title: t('shortcuts_go_wallet'), icon: WalletOutlineIcon, shortcut: 'mod+1', keywords: ['home', 'balance'], perform: go('/dashboard') },
      { id: 'go.payments', section: 'navigate', title: t('shortcuts_go_payments'), icon: SwapHorizontalOutlineIcon, shortcut: 'mod+2', keywords: ['send', 'receive', 'transfer'], perform: go('/dashboard/payments') },
      { id: 'go.messages', section: 'navigate', title: t('shortcuts_go_messages'), icon: ChatbubbleOutlineIcon, shortcut: 'mod+3', keywords: ['chat', 'chats', 'message', 'conversation', 'dm', 'group', 'inbox'], perform: go('/dashboard/messages') },
      { id: 'go.contacts', section: 'navigate', title: t('shortcuts_go_contacts'), icon: PeopleOutlineIcon, shortcut: 'mod+4', keywords: ['address book', 'people', 'recipients', 'favourites'], perform: go('/dashboard/contacts') },
      { id: 'go.activity', section: 'navigate', title: t('shortcuts_go_activity'), icon: TimeOutlineIcon, shortcut: 'mod+5', keywords: ['history', 'transactions'], perform: go('/dashboard/activity') },
      { id: 'go.apps', section: 'navigate', title: t('shortcuts_go_apps'), icon: AppsOutlineIcon, shortcut: 'mod+6', keywords: ['discover', 'connected'], perform: go('/dashboard/apps') },
      { id: 'go.collectibles', section: 'navigate', title: t('collect_go'), icon: DiamondOutlineIcon, shortcut: 'mod+7', keywords: ['ordinals', 'nft', 'cards', 'collections', 'tokens', 'art'], perform: go('/dashboard/collectibles') },
      { id: 'go.permissions', section: 'navigate', title: t('perms_cmd_go'), subtitle: t('a11y_page_apps'), icon: ShieldCheckmarkOutlineIcon, keywords: ['permissions', 'access', 'revoke', 'approvals', 'allowances', 'spending limits', 'privacy'], perform: go('/dashboard/permissions') },
      { id: 'go.settings', section: 'navigate', title: t('shortcuts_go_settings'), icon: SettingsOutlineIcon, shortcut: 'mod+,', keywords: ['preferences', 'options'], perform: go('/dashboard/settings') },
      { id: 'go.settings.advanced', section: 'navigate', title: t('settings_payments_title'), subtitle: settingsName, icon: OptionsOutlineIcon, keywords: ['fees', 'direct payments', 'privacy', 'advanced'], perform: go('/dashboard/settings/advanced') },
      // The open wallet's own settings, and the pages under them.
      { id: 'go.wallet-settings', section: 'navigate', title: t('wallet_settings_title'), icon: WalletOutlineIcon, keywords: ['wallet', 'profile', 'backup', 'identity', 'message box', 'storage', 'permissions'], perform: go('/dashboard/wallet-settings') },
      { id: 'go.settings.backup', section: 'navigate', title: t('cmd_go_backup'), subtitle: walletSettingsName, icon: ShieldCheckmarkOutlineIcon, keywords: ['recovery phrase', 'security', 'shares'], perform: go('/dashboard/settings/backup') },
      { id: 'go.settings.wallet-data', section: 'navigate', title: t('cmd_go_wallet_data'), subtitle: walletSettingsName, icon: CloudUploadOutlineIcon, keywords: ['export', 'import', 'files', 'move'], perform: go('/recovery/wallet-data') },
      { id: 'go.settings.identity', section: 'navigate', title: t('cmd_go_identity'), subtitle: walletSettingsName, icon: IdCardOutlineIcon, keywords: ['certificates', 'profile'], perform: go('/dashboard/settings/identity') },
      { id: 'go.settings.trust', section: 'navigate', title: t('cmd_go_trust'), subtitle: walletSettingsName, icon: PeopleOutlineIcon, keywords: ['certifiers'], perform: go('/dashboard/settings/trust') },
      { id: 'go.wallet-settings.advanced', section: 'navigate', title: t('wallet_settings_advanced_title'), subtitle: walletSettingsName, icon: OptionsOutlineIcon, keywords: ['message box', 'storage', 'backup server', 'permissions', 'diagnosis', 'troubleshoot', 'developer'], perform: go('/dashboard/wallet-settings/advanced') },

      { id: 'wallet.pay', section: 'wallet', title: t('cmd_pay'), subtitle: t('a11y_page_payments'), icon: ArrowUpRightIcon, keywords: ['send', 'transfer'], perform: go('/dashboard/payments') },
      { id: 'wallet.add-contact', section: 'wallet', title: t('contacts_add_title'), subtitle: t('contacts_title'), icon: PersonAddOutlineIcon, keywords: ['new contact', 'save', 'person', 'address book'], perform: go('/dashboard/contacts?add=') },
      { id: 'wallet.get-paid', section: 'wallet', title: t('cmd_get_paid'), subtitle: t('a11y_page_payments'), icon: ArrowDownLeftIcon, keywords: ['receive', 'address', 'request'], perform: go('/dashboard/payments?tab=receive') },
      { id: 'wallet.network', section: 'wallet', title: t('cmd_switch_network'), subtitle: CHAIN_NAMES[chain] || chain, icon: GlobeOutlineIcon, shortcut: 'mod+shift+,', keywords: ['mainnet', 'testnet', 'proxy', 'chain'], perform: () => window.dispatchEvent(new CustomEvent('open-network-settings')) },
      ...([
        { mode: 'light', title: t('cmd_appearance_light'), icon: SunnyOutlineIcon },
        { mode: 'dark', title: t('cmd_appearance_dark'), icon: MoonOutlineIcon },
        { mode: 'system', title: t('cmd_appearance_system'), icon: DesktopOutlineIcon },
      ] as const).map(({ mode, title, icon }): Command => ({
        id: `wallet.appearance.${mode}`, section: 'wallet', title, icon,
        subtitle: theme === mode ? t('cmd_current') : undefined,
        keywords: ['theme', 'appearance', 'mode', 'colour', 'color'],
        perform: () => live.current.updateDisplayPreferences({ theme: mode }),
      })),

      ...recentApps.slice(0, MAX_APPS).filter(app => typeof app?.domain === 'string' && app.domain).map((app): Command => ({
        id: `apps.open.${app.domain}`, section: 'apps', title: t('cmd_open_app', { name: app.name || app.domain }), subtitle: app.domain, icon: OpenOutlineIcon,
        app: { name: app.name || app.domain, domain: app.domain, iconUrl: app.iconImageUrl },
        keywords: [app.domain, 'app', 'launch'],
        perform: () => {
          try {
            const url = new URL(`https://${app.domain}`)
            void openUrl(url.href)
          } catch { toast.error(t('cmd_open_app_failed')) }
        },
      })),

      { id: 'help.troubleshoot', section: 'help', title: t('cmd_troubleshoot'), icon: MedkitOutlineIcon, keywords: ['fix', 'check', 'problem', 'repair', 'help'], perform: () => live.current.onTroubleshoot() },
      { id: 'help.tour', section: 'help', title: t('cmd_tour'), icon: HelpCircleOutlineIcon, keywords: ['guide', 'help', 'learn'], perform: () => live.current.tour.start() },
      { id: 'help.welcome', section: 'help', title: t('cmd_welcome'), icon: InformationCircleOutlineIcon, keywords: ['first run', 'intro', 'setup'], perform: () => openFirstRun() },
      { id: 'help.shortcuts', section: 'help', title: t('shortcuts_title'), icon: GridOutlineIcon, shortcut: 'mod+/', keywords: ['keys', 'keyboard', 'hotkeys'], perform: () => window.dispatchEvent(new Event(SHOW_SHORTCUTS_EVENT)) },
      { id: 'help.updates', section: 'help', title: t('cmd_check_updates'), icon: DownloadOutlineIcon, keywords: ['update', 'version', 'upgrade'], perform: () => void checkForUpdates() },
    ]
    async function checkForUpdates() {
      try {
        if (!window.electronAPI?.updates) throw new Error(t('cmd_updates_desktop_only'))
        const result = await window.electronAPI.updates.check()
        if (!result.success) throw new Error(result.error || t('cmd_updates_failed'))
        if (result.updateInfo) live.current.setManualUpdateInfo(result.updateInfo)
        else toast.success(t('cmd_up_to_date'))
      } catch (error) { toast.error((error as Error)?.message || t('cmd_updates_failed')) }
    }
    return registerCommands('global', commands)
  }, [t, history, chain, theme, recentApps])
}
