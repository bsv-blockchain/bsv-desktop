import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Link as RouterLink, Switch, Route, Redirect, useLocation } from 'react-router-dom'
import { alpha, Backdrop, Box, Button, Chip, CircularProgress, IconButton, LinearProgress, Stack, Tooltip, Typography, useMediaQuery } from '@mui/material'

import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import Menu from '../../navigation/Menu'
import SidebarIcon from '../../navigation/SidebarIcon'
import HeaderProfileButton from './HeaderProfileButton'
import HeaderLockButton from './HeaderLockButton'
import { CONTENT_OFFSET_VAR, SIDEBAR_DURATION_MS, SIDEBAR_EASE, TOGGLE_SIDEBAR_EVENT, contentOffset, readSidebarCollapsed, writeSidebarCollapsed, type SidebarLayout } from '../../navigation/sidebarState'
import { registerCommands } from '../../components/shell/commands'
import DriftBackground from '../../components/art/DriftBackground'
import { fadeAway, shellRevealSx, REVEAL_TOTAL_MS } from '../../components/shell/shellReveal'
import PageLoading from '../../components/PageLoading'
import ErrorBoundary from '../../components/ErrorBoundary'
import { TourProvider } from '../../components/tour/TourContext'
import FirstRunHost from '../../components/firstRun/FirstRun'
import KeyboardShortcuts from '../../components/shell/KeyboardShortcuts'
import TraySync from '../../components/shell/TraySync'
import CommandPalette, { CommandPaletteButton } from '../../components/shell/CommandPalette'
import { ShortcutTooltip } from '../../components/shell/Kbd'
import { WALLET_REFRESH_EVENT, hasOpenOverlay } from '../../components/shell/shortcuts'
import WhatsNew from '../../components/shell/WhatsNew'
import AnnouncementBar from '../../components/shell/AnnouncementBar'
import { dragRegion } from '../../components/shell/windowChrome'
import { useAutoLock } from '../../components/shell/useAutoLock'
import WalletHome from './WalletHome'
import Activity from './Activity'
import Contacts from './Contacts'
import Messages from './Messages'
import { MessagingHost } from '../../services/messaging/messagingStore'
import { useTranslation } from 'react-i18next'
import { RefreshIcon, SettingsOutlineIcon } from '../../components/icons'
import NetworkIcon from '../../components/NetworkIcon'
import { PageSkeleton } from '../../components/Skeleton'
import { NetworkSwitchArt } from '../../components/art/NetworkSwitchArt'
import { NETWORKS } from '../../networkConfig'
/**
 * Each page's code loads on first visit; all of it is fetched in the background once the dashboard
 * is open (see preloadPages), so moving between pages shows the page itself, with only its values
 * still loading, instead of a whole-page placeholder.
 */
const pageLoaders = {
  Payments: () => import('./Payments'),
  AppsHub: () => import('./AppsHub'),
  Collectibles: () => import('./Collectibles'),
  App: () => import('./App/Index'),
  Settings: () => import('./Settings'),
  AdvancedSettings: () => import('./Settings/AdvancedSettings'),
  WalletSettings: () => import('./WalletSettings'),
  Security: () => import('./Security'),
  YourDevices: () => import('./Settings/YourDevices'),
  MyIdentity: () => import('./MyIdentity'),
  Trust: () => import('./Trust'),
  AppAccess: () => import('./AppAccess'),
  BasketAccess: () => import('./BasketAccess'),
  ProtocolAccess: () => import('./ProtocolAccess'),
  CounterpartyAccess: () => import('./CounterpartyAccess'),
  CertificateAccess: () => import('./CertificateAccess'),
  Permissions: () => import('./Permissions'),
}
const Payments = lazy(pageLoaders.Payments)
const AppsHub = lazy(pageLoaders.AppsHub)
const Collectibles = lazy(pageLoaders.Collectibles)
const App = lazy(pageLoaders.App)
const Settings = lazy(pageLoaders.Settings)
const AdvancedSettings = lazy(pageLoaders.AdvancedSettings)
const WalletSettings = lazy(pageLoaders.WalletSettings)
const Security = lazy(pageLoaders.Security)
const YourDevices = lazy(pageLoaders.YourDevices)
const MyIdentity = lazy(pageLoaders.MyIdentity)
const Trust = lazy(pageLoaders.Trust)
const AppAccess = lazy(pageLoaders.AppAccess)
const BasketAccess = lazy(pageLoaders.BasketAccess)
const ProtocolAccess = lazy(pageLoaders.ProtocolAccess)
const CounterpartyAccess = lazy(pageLoaders.CounterpartyAccess)
const CertificateAccess = lazy(pageLoaders.CertificateAccess)
const Permissions = lazy(pageLoaders.Permissions)
/** Fetch every page's code when the browser is idle (each import is cached, so lazy() then finds it ready). */
function preloadPages() {
  const run = () => { for (const load of Object.values(pageLoaders)) void load().catch(() => { /* loaded on visit instead */ }) }
  const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback
  if (idle) idle(run, { timeout: 3000 }); else window.setTimeout(run, 1500)
}

const chainNames = { main: 'Mainnet', test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }

export default function Dashboard() {
  const { pageLoaded } = useContext(UserContext)
  const { activeProfile, chain, switchingNetwork, switchingFrom, switchingTo, managers } = useContext(WalletContext)
  const [menuOpen, setMenuOpen] = useState(false)
  const compact = useMediaQuery('(max-width:900px)')
  const wide = useMediaQuery('(min-width:1200px)')
  const layout: SidebarLayout = compact ? 'drawer' : wide ? 'docked' : 'rail'
  // Docked: collapsed or not, saved. Rail: expanding floats over the page for a moment ("peek").
  const [collapsed, setCollapsed] = useState(() => readSidebarCollapsed())
  const [peek, setPeek] = useState(false)
  const expanded = layout === 'drawer' ? true : layout === 'rail' ? peek : !collapsed
  const toggleSidebar = useCallback(() => {
    if (layout === 'drawer') setMenuOpen(open => !open)
    else if (layout === 'rail') setPeek(open => !open)
    else setCollapsed(previous => { writeSidebarCollapsed(!previous); return !previous })
  }, [layout])
  const toggleRef = useRef(toggleSidebar)
  toggleRef.current = toggleSidebar
  useEffect(() => {
    const onToggle = () => toggleRef.current()
    window.addEventListener(TOGGLE_SIDEBAR_EVENT, onToggle)
    return () => window.removeEventListener(TOGGLE_SIDEBAR_EVENT, onToggle)
  }, [])
  const location = useLocation()
  // The open profile is named in the header once there is more than one to mix up.
  // A floating sidebar closes when the page changes or the window crosses a breakpoint.
  useEffect(() => { setPeek(false) }, [location.pathname, layout])
  // …and on Esc, wherever focus is. Captured first, so Esc closes it rather than going back a page.
  useEffect(() => {
    if (!peek) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.metaKey || event.ctrlKey || event.altKey || hasOpenOverlay()) return
      event.stopPropagation()
      setPeek(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [peek])
  const area = location.pathname.split('/')[2]
  const { t } = useTranslation()
  // Settings → Lock automatically (off unless chosen).
  useAutoLock()
  // Access pages sit under Apps or Settings, as Esc's "back" does (shell/routes.ts). Backup,
  // identity and trust keep their /dashboard/settings/… addresses but sit under Wallet settings.
  // A page under Wallet settings gets its own last step: Wallet / Wallet settings / Identity.
  const walletSubpage = /^\/dashboard\/settings\/identity/.test(location.pathname) ? t('cmd_go_identity')
    : /^\/dashboard\/settings\/backup/.test(location.pathname) ? t('cmd_go_backup')
    : /^\/dashboard\/settings\/trust/.test(location.pathname) ? t('cmd_go_trust')
    : /^\/dashboard\/wallet-settings\/advanced/.test(location.pathname) ? t('wallet_settings_advanced_short') : ''
  const underWalletSettings = area === 'wallet-settings' || /^\/dashboard\/settings\/(backup|identity|trust)(\/|$)/.test(location.pathname)
  const label = underWalletSettings ? t('wallet_settings_title') : t(({ payments: 'a11y_page_payments', messages: 'msg_title', contacts: 'contacts_title', activity: 'a11y_page_activity', apps: 'a11y_page_apps', 'app-catalog': 'a11y_page_apps', app: 'a11y_page_apps', 'manage-app': 'a11y_page_apps', permissions: 'a11y_page_apps', collectibles: 'collect_title', settings: 'a11y_page_settings', basket: 'a11y_page_settings', protocol: 'a11y_page_settings', counterparty: 'a11y_page_settings', certificate: 'a11y_page_settings' } as Record<string, string>)[area] || 'home_title')
  const sidebarOpen = layout === 'drawer' ? menuOpen : expanded
  const sidebarLabel = layout === 'drawer' ? (menuOpen ? t('sidebar_close') : t('sidebar_open')) : (expanded ? t('sidebar_collapse') : t('sidebar_expand'))
  useEffect(() => { preloadPages() }, [])
  // Where the page starts, for what centres on it rather than on the window (toasts: components/Toasts.tsx).
  const pageOffset = contentOffset(layout, collapsed)
  useEffect(() => {
    document.documentElement.style.setProperty(CONTENT_OFFSET_VAR, `${pageOffset}px`)
    return () => { document.documentElement.style.removeProperty(CONTENT_OFFSET_VAR) }
  }, [pageOffset])
  useEffect(() => registerCommands('sidebar', [
    { id: 'shell.toggle-sidebar', section: 'help', title: t('shortcuts_toggle_sidebar'), icon: SidebarIcon as any, shortcut: 'mod+B', keywords: ['sidebar', 'navigation', 'collapse', 'expand', 'panel'], perform: () => toggleRef.current() },
  ]), [t])
  const refresh = () => window.dispatchEvent(new CustomEvent(WALLET_REFRESH_EVENT, { detail: { path: location.pathname } }))
  // Once the page has scrolled, the sticky header frosts over what passes under it.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 4)
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])
  // The app arriving after "Opening your wallet": plays once per mount (launch, every unlock),
  // then the styles go so later pages just appear (components/shell/shellReveal.ts).
  const [revealing, setRevealing] = useState(true)
  useEffect(() => {
    if (!pageLoaded) return
    const done = window.setTimeout(() => setRevealing(false), REVEAL_TOTAL_MS)
    return () => window.clearTimeout(done)
  }, [pageLoaded])
  if (!pageLoaded) return <PageLoading />
  if (!managers.permissionsManager && !switchingNetwork) return <Redirect to="/" />

  return <TourProvider setMenuOpen={setMenuOpen} compact={compact}><Box sx={{ minHeight: '100vh', ...(revealing && shellRevealSx) }}>
    {/* The opening screen's drifting lights, fading out under the arriving app. */}
    {revealing && <Box aria-hidden="true" sx={{ position: 'fixed', inset: 0, zIndex: -1, pointerEvents: 'none', animation: `${fadeAway} 900ms ease-out forwards`, '@media (prefers-reduced-motion: reduce)': { animationDuration: '200ms' } }}><DriftBackground speed={3} /></Box>}
    <Backdrop open={switchingNetwork} sx={{ zIndex: theme => theme.zIndex.modal + 2, bgcolor: theme => theme.tokens.scrim, backdropFilter: 'blur(3px)' }}><NetworkSwitchStatus busy={switchingNetwork} from={switchingFrom} to={switchingTo ?? chain} /></Backdrop>
    <Menu menuOpen={menuOpen} setMenuOpen={setMenuOpen} layout={layout} expanded={expanded} onToggle={toggleSidebar} onPeekClose={() => setPeek(false)} toggleLabel={layout === 'drawer' ? t('sidebar_close') : sidebarLabel} />
    <FirstRunHost />
    <KeyboardShortcuts />
    <TraySync />
    {/* Messages for the open profile, while the wallet is unlocked (services/messaging). */}
    <MessagingHost />
    <CommandPalette />
    <WhatsNew />
    {/* The page moves with a docked sidebar, in step with it; a floating one goes over it. */}
    <Box sx={{ pb: 'var(--announcement-height, 0px)', ml: `${contentOffset(layout, collapsed)}px`, transition: `margin-left ${SIDEBAR_DURATION_MS}ms ${SIDEBAR_EASE}`, '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
      {/* Sticky, as Raycast's and Linear's: the page scrolls under it, through frosted glass; a hairline
          appears once something is underneath. */}
      <Box component="header" sx={{ position: 'sticky', top: 0, zIndex: theme => theme.zIndex.appBar, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', alignItems: 'center', columnGap: 2, px: { xs: 2.5, md: 5 }, minHeight: 72, ...dragRegion,
        bgcolor: theme => alpha(theme.palette.background.default, scrolled ? 0.72 : 0), backdropFilter: scrolled ? 'saturate(180%) blur(20px)' : 'none',
        boxShadow: theme => scrolled ? `0 1px 0 ${theme.tokens.hairline}` : 'none', transition: 'background-color 160ms ease, box-shadow 160ms ease' }}>
        <Stack direction="row" gap={1} alignItems="center">{/* The sidebar's logo toggles it; only the hidden drawer (narrow windows) needs a way in from here. */}{layout === 'drawer' && <><ShortcutTooltip label={sidebarLabel} shortcut="mod+B"><IconButton aria-label={sidebarLabel} aria-expanded={sidebarOpen} aria-controls="app-sidebar" onClick={toggleSidebar} sx={{ color: 'text.secondary', ml: -1 }}><SidebarIcon sx={{ fontSize: 20 }} /></IconButton></ShortcutTooltip><Box aria-hidden="true" sx={{ width: '1px', height: 18, bgcolor: 'divider', mx: 0.5 }} /></>}<Typography component="nav" aria-label={t('a11y_breadcrumb')} variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>{/* Home is the root: just its name. Elsewhere "Wallet / Page", and Wallet goes home. */}{area && <><Box component={RouterLink} to="/dashboard" sx={{ color: 'text.secondary', textDecoration: 'none', borderRadius: 1, px: 0.5, mx: -0.5, transition: 'color 120ms, background-color 120ms', '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary } }}>{t('home_title')}</Box><Box component="span" aria-hidden="true" sx={{ mx: 1.5, color: 'text.secondary' }}>/</Box></>}{walletSubpage ? <><Box component={RouterLink} to="/dashboard/wallet-settings" sx={{ color: 'text.secondary', textDecoration: 'none', borderRadius: 1, px: 0.5, mx: -0.5, transition: 'color 120ms, background-color 120ms', '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary } }}>{label}</Box><Box component="span" aria-hidden="true" sx={{ mx: 1.5, color: 'text.secondary' }}>/</Box><Box component="span" aria-current="page" sx={{ color: 'text.primary', fontWeight: 600 }}>{walletSubpage}</Box></> : <Box component="span" aria-current="page" sx={{ color: 'text.primary', fontWeight: 600 /* current page stands out in the breadcrumb */ }}>{label}</Box>}</Typography>{/* On the wallet's own page, its settings sit right beside its name. */}{!area && <Tooltip title={t('wallet_settings_title')}><IconButton component={RouterLink} to="/dashboard/wallet-settings" size="small" aria-label={t('wallet_settings_title')} sx={{ color: 'text.secondary', ml: -0.5 }}><SettingsOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>}</Stack>
        {/* Search sits in the middle of the header (three columns: path, search, tools). */}
        <Box sx={{ justifySelf: compact ? 'end' : 'center' /* narrow: beside the tools on the right */ }}><CommandPaletteButton compact={compact} /></Box>
        <Stack direction="row" gap={1} alignItems="center" sx={{ justifySelf: 'end', minWidth: 0 }}>
          {/* Lock, one click from every page (⌘L does the same). */}<HeaderLockButton />
          <ShortcutTooltip label={t('header_refresh')} shortcut="mod+R"><IconButton aria-label={t('header_refresh')} onClick={refresh} sx={{ color: 'text.secondary' }}><RefreshIcon sx={{ fontSize: 19 }} /></IconButton></ShortcutTooltip>
          {/* Always here (the sidebar no longer has it): which wallet is open, and the way to switch or add one. */}{activeProfile && <HeaderProfileButton name={activeProfile.name || t('home_my_wallet')} identityKey={activeProfile.identityKey} compact={compact} />}
          {/* The network as its icon; the tooltip names it and how to change it. A test network gets an orange dot. */}
          <ShortcutTooltip label={t('header_network_tooltip', { network: chainNames[chain] || chain })} shortcut="mod+shift+,"><IconButton onClick={() => window.dispatchEvent(new CustomEvent('open-network-settings'))} aria-label={t('header_network_label', { network: chainNames[chain] || chain })} sx={{ color: 'text.secondary', position: 'relative' }}>
            <NetworkIcon network={chain} sx={{ fontSize: 19 }} />
            {chain !== 'main' && <Box component="span" aria-hidden="true" sx={{ position: 'absolute', top: 7, right: 7, width: 8, height: 8, borderRadius: '50%', bgcolor: theme => theme.tokens.warning, boxShadow: theme => `0 0 0 2px ${theme.palette.background.default}` }} />}
          </IconButton></ShortcutTooltip>
        </Stack>
      </Box>
      <Box component="main" key={`${activeProfile?.identityKey || 'wallet'}-${chain}`} sx={{ maxWidth: 1320, mx: 'auto', px: { xs: 2.5, md: 5 }, pt: { xs: 3, md: 5 }, pb: 6 }}>
        <ErrorBoundary><Suspense fallback={<PageSkeleton label={t('a11y_loading')} />}><Switch>
          <Route exact path="/dashboard" component={WalletHome} />
          <Route path="/dashboard/payments" component={Payments} />
          <Route path="/dashboard/messages" component={Messages} />
          <Route path="/dashboard/contacts" component={Contacts} />
          <Route path="/dashboard/activity" component={Activity} />
          <Route path="/dashboard/settings/backup" component={Security} />
          <Route path="/dashboard/settings/devices" component={YourDevices} />
          <Route path="/dashboard/settings/advanced" render={() => <AdvancedSettings part="device" />} />
          <Route path="/dashboard/settings/identity" component={MyIdentity} />
          <Route path="/dashboard/settings/trust" component={Trust} />
          <Route path="/dashboard/settings" component={Settings} />
          <Route path="/dashboard/wallet-settings/advanced" render={() => <AdvancedSettings part="wallet" />} />
          <Route path="/dashboard/wallet-settings" component={WalletSettings} />
          <Redirect from="/dashboard/app-catalog" to="/dashboard/apps" />
          <Route path="/dashboard/apps" component={AppsHub} />
          <Route path="/dashboard/collectibles/:collectionId?" component={Collectibles} />
          <Route path="/dashboard/app" component={App} />
          <Route path="/dashboard/permissions" component={Permissions} />
          <Route path="/dashboard/manage-app/:originator" component={AppAccess} />
          <Route path="/dashboard/basket/:basketId" component={BasketAccess} />
          <Route path="/dashboard/protocol/:protocolId/:securityLevel" component={ProtocolAccess} />
          <Route path="/dashboard/counterparty/:counterparty" component={CounterpartyAccess} />
          <Route path="/dashboard/certificate/:certType" component={CertificateAccess} />
          <Redirect from="/dashboard/legacybridge" to="/dashboard/payments?tab=receive" />
          <Redirect from="/dashboard/transfers" to="/dashboard/payments" />
          <Redirect from="/dashboard/peer-tokens" to="/dashboard/payments" />
          <Redirect from="/dashboard/security" to="/dashboard/settings/backup" />
          <Redirect from="/dashboard/identity" to="/dashboard/settings/identity" />
          <Redirect from="/dashboard/trust" to="/dashboard/settings/trust" />
          <Redirect to="/dashboard" />
        </Switch></Suspense></ErrorBoundary>
      </Box>
    </Box>
    {/* Full width along the bottom; the sidebar and page end above it (--announcement-height). */}
    <AnnouncementBar />
  </Box></TourProvider>
}

/**
 * While the wallet switches networks: where it's going (the network's icon and name), a picture
 * of the wallet crossing over, and what changes and what doesn't. The closed Backdrop stays
 * mounted, so the words are only there while a switch is under way: once the wallet is open on
 * the new network the status region is empty again.
 */
function NetworkSwitchStatus({ busy, from, to }: { busy: boolean; from?: string; to: string }) {
  const { t } = useTranslation()
  const name = NETWORKS.find(network => network.id === to)?.label ?? to
  const test = to !== 'main'
  return (
    <Stack role="status" aria-live="polite" alignItems="center" gap={2} sx={{ bgcolor: 'background.paper', color: 'text.primary', px: 4, pt: 3, pb: 3.5, borderRadius: 5, width: 'min(400px, calc(100vw - 32px))', textAlign: 'center', boxShadow: theme => `0 24px 80px ${alpha(theme.palette.common.black, 0.25)}` }}>
      {busy && <>
        <NetworkSwitchArt from={from} to={to} scale={0.9} />
        <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t('netswitch_title')}</Typography>
        <Stack direction="row" alignItems="center" gap={1} sx={{ mt: -0.5, px: 1.75, py: 0.75, borderRadius: 999, bgcolor: theme => test ? alpha(theme.palette.warning.main, 0.12) : theme.tokens.fillTertiary, color: test ? 'warning.main' : 'text.primary' }}>
          <NetworkIcon network={to} sx={{ fontSize: 18 }} aria-hidden />
          <Typography variant="subtitle1" component="span" sx={{ fontWeight: 600, color: 'inherit' }}>{name}</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '36ch', textWrap: 'balance' }}>{t(test ? 'netswitch_body_test' : 'netswitch_body_main')}</Typography>
        <LinearProgress sx={{ width: 200, borderRadius: 2, mt: 0.5 }} aria-hidden />
      </>}
    </Stack>
  )
}
