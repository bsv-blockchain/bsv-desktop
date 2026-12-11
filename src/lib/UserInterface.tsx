import WalletData from './pages/WalletData'
import React, { useContext, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Box } from '@mui/material'
import './i18n'
import { LanguageProvider } from './i18n/LanguageContext'
import { WalletContextProvider } from './WalletContext'
import { HashRouter as Router, Route, Switch, useLocation } from 'react-router-dom'
import { BreakpointProvider } from './utils/useBreakpoints'
import { ExchangeRateContextProvider } from './components/AmountDisplay/ExchangeRateContextProvider'
import Greeter from './pages/Greeter'
import TrayLabels from './components/shell/TrayLabels'
import Dashboard from './pages/Dashboard'
import RecoverPresentationKey from './pages/Recovery/RecoverPresentationKey'
import RecoverPassword from './pages/Recovery/RecoverPassword'
import Recovery from './pages/Recovery'
import BasketAccessHandler from './components/BasketAccessHandler'
import CertificateAccessHandler from './components/CertificateAccessHandler'
import ProtocolPermissionHandler from './components/ProtocolPermissionHandler'
import PasswordHandler from './components/PasswordHandler'
import RecoveryKeyHandler from './components/RecoveryKeyHandler'
import FundingHandler from './components/FundingHandler'
import SpendingAuthorizationHandler from './components/SpendingAuthorizationHandler'
import AuthRedirector from './navigation/AuthRedirector'
import Toasts from './components/Toasts'
import PaymentToasts from './components/PaymentToasts'
import AutoPayToasts from './components/autoPay/AutoPayToasts'
import SystemNotifications from './components/shell/SystemNotifications'
import { WalletInterface } from '@bsv/sdk'
import { AppThemeProvider } from './components/Theme'
import type { PermissionModuleDefinition } from './permissionModules/types'

// Define queries for responsive design
const queries = {
  xs: '(max-width: 500px)',
  sm: '(max-width: 720px)',
  md: '(max-width: 1024px)',
  or: '(orientation: portrait)'
}

// Import NativeHandlers from UserContext to avoid circular dependency
import { NativeHandlers, UserContext, UserContextProvider } from './UserContext'
import GroupPermissionHandler from './components/GroupPermissionHandler'
import CounterpartyPermissionHandler from './components/CounterpartyPermissionHandler'
import { UpdateNotification } from './components/UpdateNotification'
import PrivacyPolicy from './pages/Policies/privacy'
import UsagePolicy from './pages/Policies/usage'
import NetworkSettingsDialog from './components/NetworkSettingsDialog'
import CertTrustSheet from './components/CertTrustSheet'
import ApprovalPanelHost from './components/permissions/ApprovalPanel'
import SavedEverywhereNotice from './components/permissions/SavedEverywhereNotice'

interface UserInterfaceProps {
  onWalletReady: (wallet: WalletInterface) => Promise<(() => void) | undefined>;
  /**
   * Native handlers that can be injected to provide platform-specific functionality.
   * Includes:
   * - isFocused: Check if the application window is focused
   * - onFocusRequested: Request focus for the application window
   * - onFocusRelinquished: Relinquish focus from the application window
   * - onDownloadFile: Download a file (works across browser, Tauri, extensions)
   */
  nativeHandlers?: NativeHandlers;
  appVersion?: string;
  appName?: string;
  permissionModules?: PermissionModuleDefinition[];
}

const UserInterface: React.FC<UserInterfaceProps> = ({ onWalletReady, nativeHandlers, appVersion, appName, permissionModules }) => {
  return (
    <LanguageProvider>
    <UserContextProvider nativeHandlers={nativeHandlers} appVersion={appVersion} appName={appName}>
      <WalletContextProvider onWalletReady={onWalletReady} permissionModules={permissionModules}>
        <AppThemeProvider>
          <ExchangeRateContextProvider>
            <Router>
              <SkipToMain />
              <TrayLabels />
              <RouteFocusAndTitle appName={appName || 'BSV Browser'} />
              <AuthRedirector />
              <BreakpointProvider queries={queries}>
                <PasswordHandler />
                <RecoveryKeyHandler />
                <FundingHandler />
                <BasketAccessHandler />
                <CertificateAccessHandler />
                <ProtocolPermissionHandler />
                <SpendingAuthorizationHandler />
                <Toasts />
                <PaymentToasts />
                <AutoPayToasts />
                <SystemNotifications />
                <GroupPermissionHandler />
                <CounterpartyPermissionHandler />
                <ApprovalPanelHost />
                <SavedEverywhereNotice />
                <UpdateNotificationWrapper />
                <NetworkSettingsDialog />
                <CertTrustSheet />
                <Switch>
                  <Route exact path='/' component={Greeter} />
                  <Route path='/dashboard' component={Dashboard} />
                  <Route exact path='/recovery/presentation-key' component={RecoverPresentationKey} />
                  <Route exact path='/recovery/password' component={RecoverPassword} />
                  <Route exact path='/recovery/wallet-data' component={WalletData} />
                  <Route exact path='/recovery' component={Recovery} />
                  <Route exact path='/privacy' component={PrivacyPolicy} />
                  <Route exact path='/usage' component={UsagePolicy} />
                </Switch>
              </BreakpointProvider>
            </Router>
          </ExchangeRateContextProvider>
        </AppThemeProvider>
      </WalletContextProvider>
    </UserContextProvider>
    </LanguageProvider>
  )
}

/** Focus the page's <main>; pages without one fall back to the first heading. */
function focusMain(preferHeading: boolean) {
  const main = document.querySelector('main')
  const target = (preferHeading ? main?.querySelector<HTMLElement>('h1') : null) || main || document.querySelector<HTMLElement>('h1')
  if (!target) return false
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: false })
  return true
}

/**
 * "Skip to main content": the first focusable element, shown when focused (WCAG 2.4.1).
 * A button-like link, because a #fragment would change the HashRouter route.
 */
const SkipToMain: React.FC = () => {
  const { t } = useTranslation()
  return (
    <Box
      component="a"
      href="#"
      onClick={(event: React.MouseEvent) => { event.preventDefault(); focusMain(false) }}
      sx={{
        position: 'fixed',
        top: 8,
        insetInlineStart: 8,
        zIndex: theme => theme.zIndex.tooltip + 1,
        px: 2,
        py: 1.25,
        borderRadius: 2,
        bgcolor: 'background.paper',
        color: 'text.primary',
        // A floating layer: lifted by shadow, not outlined; the focus ring still draws on focus.
        boxShadow: theme => theme.palette.mode === 'dark' ? '0 8px 24px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.06)' : '0 8px 24px rgba(0, 0, 0, 0.16)',
        typography: 'subtitle2',
        textDecoration: 'underline',
        transform: 'translateY(-200%)',
        '&:focus, &:focus-visible': { transform: 'none' },
      }}
    >
      {t('a11y_skip_to_main')}
    </Box>
  )
}

/** Title for each route, so the window title says where you are (WCAG 2.4.2). */
function pageTitleKey(pathname: string): string {
  if (pathname === '/') return 'a11y_page_welcome'
  if (pathname.startsWith('/recovery/password')) return 'recover_password_page_title'
  if (pathname.startsWith('/recovery/presentation-key')) return 'recover_key_page_title'
  if (pathname.startsWith('/recovery/wallet-data')) return 'a11y_page_wallet_data'
  if (pathname.startsWith('/recovery')) return 'a11y_page_recovery'
  if (pathname.startsWith('/privacy')) return 'a11y_page_privacy'
  if (pathname.startsWith('/usage')) return 'a11y_page_terms'
  const area = pathname.split('/')[2] || ''
  if (area === 'payments') return 'a11y_page_payments'
  if (area === 'activity') return 'a11y_page_activity'
  if (['apps', 'app-catalog', 'app', 'manage-app'].includes(area)) return 'a11y_page_apps'
  if (area === 'contacts') return 'contacts_title'
  if (area === 'collectibles') return 'collect_title'
  if (area === 'messages') return 'msg_title'
  if (area === 'permissions') return 'perms_title'
  if (area === 'wallet-settings') return 'wallet_settings_title'
  if (['settings', 'basket', 'protocol', 'counterparty', 'certificate'].includes(area)) return 'a11y_page_settings'
  return 'a11y_page_wallet'
}

/**
 * On route change: update document.title and move focus to the new page's main
 * heading, so screen reader users hear that the page changed (WCAG 2.4.2, 2.4.3).
 * Focus is left alone on first load and while a dialog (e.g. the tour) holds it.
 */
const RouteFocusAndTitle: React.FC<{ appName: string }> = ({ appName }) => {
  const { t, i18n } = useTranslation()
  const { pathname } = useLocation()
  const previous = useRef<string | null>(null)

  useEffect(() => {
    document.title = `${t(pageTitleKey(pathname))} – ${appName}`
  }, [pathname, appName, t, i18n.language])

  useEffect(() => {
    const first = previous.current === null
    const unchanged = previous.current === pathname
    previous.current = pathname
    if (first || unchanged) return
    let tries = 0
    const timer = window.setInterval(() => {
      tries++
      const active = document.activeElement
      if (active?.closest('[role="dialog"], [role="alertdialog"]')) { window.clearInterval(timer); return }
      // Lazy pages may render their heading a moment later.
      const heading = document.querySelector('main h1')
      if (heading || tries >= 10) {
        window.clearInterval(timer)
        focusMain(true)
      }
    }, 100)
    return () => window.clearInterval(timer)
  }, [pathname])

  return null
}

// Wrapper component to connect UpdateNotification to UserContext
const UpdateNotificationWrapper: React.FC = () => {
  const { manualUpdateInfo, setManualUpdateInfo } = useContext(UserContext);

  return (
    <UpdateNotification
      manualUpdateInfo={manualUpdateInfo}
      onDismissManualUpdate={() => setManualUpdateInfo(null)}
    />
  );
};

export default UserInterface
