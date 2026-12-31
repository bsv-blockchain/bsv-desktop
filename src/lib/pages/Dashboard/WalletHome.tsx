import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Alert, Box, Button, Paper, Stack, Tab, Tabs, Tooltip, Typography } from '@mui/material'
import { pillTabs } from '../../components/pillTabs'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../WalletContext'
import { useWalletOverview } from '../../hooks/useWalletOverview'
import { ActivityList } from './Activity'
import WalletCheckDialog from '../../components/WalletCheckDialog'
import { useWalletRefresh } from './useWalletRefresh'
import { useTour } from '../../components/tour/TourContext'
import { isDefaultProfile, readTourDone, TOUR_DONE_EVENT } from '../../components/tour/autoTour'
import { ShortcutKeys } from '../../components/shell/Kbd'
import { ariaKeyShortcuts, isMacPlatform, SHOW_SHORTCUTS_EVENT } from '../../components/shell/shortcuts'
import { markFirstRunSeen, openFirstRun, shouldShowFirstRun } from '../../components/firstRun/firstRunStore'
import { CompassOutlineIcon, MedkitOutlineIcon, ArrowForwardIcon, EyeOffOutlineIcon, RefreshIcon, ShieldCheckmarkOutlineIcon } from '../../components/icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../components/icons/moneyArrows'
import BalanceCard, { useHideBalance } from './home/BalanceCard'
import TryOutCard from '../../components/tryout/TryOutCard'
import { activityState } from './activity/activityModel'
import { usePaymentRequestCount } from '../../components/shell/usePaymentsWaiting'
import { useQuickPeople } from './home/useQuickPeople'
import RecentAppsCard from './home/RecentAppsCard'
import HomeCollectiblesCard from './home/HomeCollectiblesCard'
import { useActionTimes } from './activity/useActionTimes'
import { useCollectibles } from './Collectibles/useCollectibles'
import type { Chain } from '../../utils/woc'
import { MoveSettingsPrompt } from '../../components/localData'
import { usePageCommands } from '../../components/shell/commands'

type HomeTab = 'activity' | 'apps' | 'collectibles'
const HOME_TAB_KEY = 'homeTab'

export default function WalletHome() {
  const { activeProfile, chain, useRemoteStorage, managers, recentApps } = useContext(WalletContext)
  const [balanceHidden, setBalanceHidden] = useHideBalance()
  const { t, i18n } = useTranslation()
  const overview = useWalletOverview()
  const { balance, actions, totalActions, loading, error, refresh } = overview
  // Activity or App connections, remembered on this computer.
  const [homeTab, setHomeTab] = useState<HomeTab>(() => { try { const saved = localStorage.getItem(HOME_TAB_KEY); return saved === 'apps' || saved === 'collectibles' ? saved : 'activity' } catch { return 'activity' } })
  // The wallet's collectibles, for their tab (read once and shared with the Collectibles page).
  const collectibles = useCollectibles()
  // When each recent action happened, for rows where nothing moved (they show it in the amount's place).
  const activityTimes = useActionTimes(actions.slice(0, 6))
  const numbers = new Intl.NumberFormat(i18n.language)
  const chooseHomeTab = (next: HomeTab) => { setHomeTab(next); try { localStorage.setItem(HOME_TAB_KEY, next) } catch { /* lasts until reload */ } }
  useWalletRefresh(refresh)
  // For the balance card: what is still on its way, requests waiting, and people to pay in one click.
  const pending = useMemo(() => actions.reduce((sum, action) => {
    if (activityState(action.status) !== 'pending') return sum
    if (action.satoshis > 0) sum.in += action.satoshis; else sum.out += -action.satoshis
    return sum
  }, { in: 0, out: 0 }), [actions])
  const requestCount = usePaymentRequestCount()
  const people = useQuickPeople()
  // Try again swaps the error for the skeleton: focus stays on the list rather than falling to the page.
  const activityList = useRef<HTMLDivElement>(null)
  const retryActivity = () => { activityList.current?.focus(); void refresh() }
  const activityFailed = !!error && !actions.length
  const [checkOpen, setCheckOpen] = useState(false)
  const history = useHistory()
  // The page's actions in the ⌘K palette. Pay only opens the Send form: every payment is still reviewed.
  usePageCommands('wallet', [
    { id: 'wallet.refresh', title: t('cmd_wallet_refresh'), section: 'page', icon: RefreshIcon, shortcut: 'mod+R', perform: () => void refresh() },
    { id: 'wallet.pay', title: t('cmd_pay'), section: 'page', icon: ArrowUpRightIcon, shortcut: 'mod+N', keywords: ['send'], perform: () => history.push('/dashboard/payments?tab=send') },
    { id: 'wallet.get-paid', title: t('cmd_get_paid'), section: 'page', icon: ArrowDownLeftIcon, shortcut: 'mod+shift+N', keywords: ['receive', 'request'], perform: () => history.push('/dashboard/payments?tab=receive') },
    { id: 'wallet.hide-balance', title: balanceHidden ? t('home_show_balance') : t('home_hide_balance'), section: 'page', icon: EyeOffOutlineIcon, keywords: ['privacy', 'conceal', 'balance'], perform: () => setBalanceHidden(!balanceHidden) },
    { id: 'wallet.back-up', title: t('cmd_wallet_back_up'), section: 'page', icon: ShieldCheckmarkOutlineIcon, keywords: ['recovery', 'backup'], perform: () => history.push('/dashboard/settings/backup') },
  ], [t, refresh, history, balanceHidden, setBalanceHidden])
  const tour = useTour()
  const [tourDone, setTourDone] = useState(readTourDone)
  useEffect(() => { const update = () => setTourDone(readTourDone()); window.addEventListener(TOUR_DONE_EVENT, update); return () => window.removeEventListener(TOUR_DONE_EVENT, update) }, [])
  // New wallets (nothing in them yet) get the first-run welcome once, on the default profile
  // only; its last step offers the tour. Marked before opening so a remount or StrictMode's
  // second effect can't open it again.
  useEffect(() => {
    const defaultProfile = isDefaultProfile(activeProfile?.identityKey, managers.walletManager)
    if (tour.active || !shouldShowFirstRun({ balance, loading, profileId: activeProfile?.id, defaultProfile })) return
    markFirstRunSeen(activeProfile!.id)
    openFirstRun()
  }, [balance, loading, activeProfile?.id, activeProfile?.identityKey, managers.walletManager, tour])
  // The same page width as Activity, Apps and Settings.
  return <Box sx={{ maxWidth: 880 }}>
    {/* The balance leads, as in CleanMyMac or 1Password: the page title is for screen readers
        and the window title, and the header already names the page. */}
    <Typography variant="h1" sx={visuallyHidden}>{t('home_title')}</Typography>
    {/* Nothing loaded at all: the activity card says so, with Try again (one alert, not two). */}
    {error && !activityFailed && <Alert severity="error" sx={{ mb: 3 }} action={<Button onClick={() => void refresh()}>{t('try_again')}</Button>}>{t('collect_refresh_failed')}</Alert>}
    {/* data-reveal-stagger: after the wallet opens, these arrive one by one (components/shell/shellReveal.ts). */}
    <Stack gap={3} data-reveal-stagger>
      {/* Every visit: the balance and the three things people come to do. */}
      <BalanceCard balance={balance} loading={loading} chain={chain} profileName={activeProfile?.name || t('home_my_wallet')} remote={useRemoteStorage} identityKey={activeProfile?.identityKey} pendingIn={pending.in} pendingOut={pending.out} requests={requestCount} people={people} actions={actions} totalActions={totalActions} />
      {/* A try-out wallet: what it is, and the ways on (keep it, or a wallet of your own). */}
      <TryOutCard />
      {/* A wallet restored here with nothing local yet: offer to bring settings and notes along. */}
      <MoveSettingsPrompt />
      {/* To-dos (payments waiting, backing up, auto-lock) are in the announcement bar at the top. */}
      {/* What just happened, and the apps to go back to: one section with tabs, as elsewhere in the app. */}
      <Box component="section" aria-label={t('home_recent_title')}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ mb: 1.5 }}>
          <Tabs value={homeTab} onChange={(_, next: HomeTab) => chooseHomeTab(next)} aria-label={t('home_recent_title')} sx={pillTabs}>
            <Tab value="activity" id="home-tab-activity" aria-controls="home-tabpanel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('home_tab_activity')}{totalActions > 0 && <Box component="span" sx={{ marginInlineStart: 0.75, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 }}>{totalActions}</Box>}</Box>} />
            <Tab value="apps" id="home-tab-apps" aria-controls="home-tabpanel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('home_tab_apps')}<Box component="span" sx={{ marginInlineStart: 0.75, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 }}>{recentApps.length}</Box></Box>} />
            <Tab value="collectibles" id="home-tab-collectibles" aria-controls="home-tabpanel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('collect_title')}<Box component="span" sx={{ marginInlineStart: 0.75, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 }}>{collectibles.loaded ? numbers.format(collectibles.items.length) : ''}</Box></Box>} />
          </Tabs>
          {homeTab === 'collectibles'
            ? <Button component={RouterLink} to="/dashboard/collectibles" size="small" sx={{ color: 'text.secondary' }} endIcon={<ArrowForwardIcon fontSize="small" />}>{t('home_view_all')}</Button>
            : homeTab === 'activity'
            ? <Button component={RouterLink} to="/dashboard/activity" size="small" sx={{ color: 'text.secondary' }} endIcon={<ArrowForwardIcon fontSize="small" />}>{t('home_view_all')}</Button>
            : <Button component={RouterLink} to={recentApps.length ? '/dashboard/apps?tab=connected' : '/dashboard/apps'} size="small" sx={{ color: 'text.secondary' }} endIcon={<ArrowForwardIcon fontSize="small" />}>{t('home_all_apps')}</Button>}
        </Stack>
        <Box id="home-tabpanel" role="tabpanel" aria-labelledby={`home-tab-${homeTab}`}>
          {homeTab === 'collectibles'
            ? <HomeCollectiblesCard items={collectibles.items} loading={!collectibles.loaded} chain={chain as Chain} wallet={collectibles.wallet} originator={collectibles.originator} />
            : homeTab === 'activity'
            ? <Paper ref={activityList} tabIndex={-1} sx={{ borderRadius: 4, overflow: 'hidden', outline: 'none' }}><ActivityList actions={actions.slice(0, 6)} overview={overview} times={activityTimes} dayHeadings={false} loading={loading} failed={activityFailed && !loading} onRetry={retryActivity} skeletonRows={6} emptyAction masked={balanceHidden} /></Paper>
            : <RecentAppsCard apps={recentApps} />}
        </Box>
      </Box>
      {/* Rarely: help. A quiet line, not a card (the tour's last step points here). */}
      {/* The page's quiet foot: help, when it's wanted. The tour drops out once it has been finished
          (it stays in ⌘K and the Help menu). */}
      <Stack component="nav" aria-label={t('home_help_label')} data-tour="need-help" direction="row" justifyContent="center" flexWrap="wrap" gap={1} sx={{ pt: 3 }}>
        {[
          { key: 'troubleshoot', icon: <MedkitOutlineIcon />, label: t('home_troubleshoot'), hint: t('home_troubleshoot_hint'), onClick: () => setCheckOpen(true) },
          ...(tourDone ? [] : [{ key: 'tour', icon: <CompassOutlineIcon />, label: t('home_take_tour'), hint: t('home_take_tour_hint'), onClick: tour.start }]),
          { key: 'shortcuts', icon: undefined, label: t('shortcuts_title'), hint: t('home_shortcuts_hint'), onClick: () => window.dispatchEvent(new Event(SHOW_SHORTCUTS_EVENT)), keys: 'mod+/' },
        ].map(item => <Tooltip key={item.key} title={item.hint} describeChild>
          <Button size="small" startIcon={item.icon} onClick={item.onClick} aria-keyshortcuts={item.keys ? ariaKeyShortcuts(item.keys, isMacPlatform()) : undefined}
            sx={{ borderRadius: 999, px: 1.5, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }, '& .MuiButton-startIcon svg': { fontSize: 16 } }}>
            {item.label}{item.keys && <ShortcutKeys shortcut={item.keys} sx={{ ml: 1, '& kbd': { minWidth: 18, height: 18, fontSize: 11 } }} />}
          </Button>
        </Tooltip>)}
      </Stack>
    </Stack>
    <WalletCheckDialog open={checkOpen} onClose={() => setCheckOpen(false)} />
  </Box>
}
