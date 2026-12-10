import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, NavLink, useHistory, useLocation } from 'react-router-dom'

import { Box, Button, ClickAwayListener, Drawer, IconButton, List, ListItem, ListItemButton, ListItemIcon, ListItemText, Stack, TextField, Tooltip, Typography, alpha } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { toast } from '../utils/toast'
import { Trans, useTranslation } from 'react-i18next'
import { useTour } from '../components/tour/TourContext'
import { WalletContext } from '../WalletContext'
import AppLogo from '../components/AppLogo'
import WalletAvatar from '../components/WalletAvatar'
import { TRAFFIC_LIGHT_INSET, dragRegion, macWindowChrome } from '../components/shell/windowChrome'
import BottomSheet from '../components/BottomSheet'
import type { WalletProfile } from '../types/WalletProfile'
import * as secrets from '../services/secrets'
import { getWalletService } from '../hooks/useWalletService'
import RemoveWalletDialog from '../components/RemoveWalletDialog'
import DeleteProfileDialog from '../components/DeleteProfileDialog'
import AddPhraseSheet from '../components/profiles/AddPhraseSheet'
import { markWalletBackedUp } from '../services/walletCheck/backupMarker'
import { arrangeProfiles, hideProfile, hideRefusal, isProfileHidden, moveProfile, pruneProfileLayout, readProfileLayout, saveProfileLayout, showProfile, visibleProfiles, type ProfileLayout } from '../services/profileOrder'
import { forgetProfileOverrides, setActiveSettingsProfile } from '../utils/profileSettings'
import TryOutChip from '../components/tryout/TryOutChip'
import { MnemonicProfileWalletManager } from '../services/MnemonicProfileWalletManager'
import { beginUserWalletOperation, setHttpBridgePaused, walletChangeBlocker } from '../services/httpBridgeSession'
import { usePaymentsWaiting } from '../components/shell/usePaymentsWaiting'
import { registerCommands } from '../components/shell/commands'
import { LOCK_WALLET_EVENT, rememberLockScreenHasProfiles, rememberLockScreenProfileName, takeProfilesAfterUnlock, type LockWalletDetail } from '../components/shell/autoLock'
import { ShortcutKeys, ShortcutTooltip } from '../components/shell/Kbd'
import { ariaKeyShortcuts, hasOpenOverlay, isMacPlatform, matchProfileShortcut } from '../components/shell/shortcuts'
import { buildProfileCommands, profileForShortcut, profileShortcuts } from '../components/shell/profileCommands'
import { WALLET_PROFILES_CHANGED_EVENT } from './useProfileCount'
import { readProfileColor, rememberLastOpenProfileColor, WALLET_COLOR_CHANGED_EVENT } from '../services/walletColors'
import { OPEN_WALLET_PROFILES_EVENT, SIDEBAR_DURATION_MS, SIDEBAR_EASE, SIDEBAR_RAIL_WIDTH, SIDEBAR_WIDTH, type SidebarLayout } from './sidebarState'
import { TimeOutlineIcon, AddIcon, CheckmarkCircleIcon, ChevronForwardIcon, AppsOutlineIcon, CheckmarkIcon, ChevronUpIcon, CloseIcon, DiamondOutlineIcon, ArrowUpIcon, ArrowDownIcon, EyeOutlineIcon, EyeOffOutlineIcon, TrashOutlineIcon, LockClosedOutlineIcon, LogOutOutlineIcon, PeopleOutlineIcon, PersonCircleOutlineIcon, PencilOutlineIcon, ReceiptOutlineIcon, SettingsOutlineIcon, SwapHorizontalOutlineIcon, WalletOutlineIcon } from '../components/icons'

/** Each page's shortcut is shown in its tooltip (shell/shortcuts.ts). `id` names the tour anchor; `labelKey` is the translated label. */
const items = [
  { id: 'wallet', labelKey: 'home_title', path: '/dashboard', icon: WalletOutlineIcon, exact: true, shortcut: 'mod+1' },
  { id: 'payments', labelKey: 'a11y_page_payments', path: '/dashboard/payments', icon: SwapHorizontalOutlineIcon, shortcut: 'mod+2' },
  { id: 'contacts', labelKey: 'contacts_title', path: '/dashboard/contacts', icon: PeopleOutlineIcon, shortcut: 'mod+3' },
  { id: 'activity', labelKey: 'a11y_page_activity', path: '/dashboard/activity', icon: TimeOutlineIcon, shortcut: 'mod+4' },
  { id: 'apps', labelKey: 'a11y_page_apps', path: '/dashboard/apps', icon: AppsOutlineIcon, shortcut: 'mod+5' },
  { id: 'collectibles', labelKey: 'collect_title', path: '/dashboard/collectibles', icon: DiamondOutlineIcon, shortcut: 'mod+6' },
  { id: 'settings', labelKey: 'a11y_page_settings', path: '/dashboard/settings', icon: SettingsOutlineIcon, shortcut: 'mod+7' },
]

/** The motion every part of the sidebar shares, so labels, width and page move as one. */
const motion = (properties: string) => ({ transition: properties.split(',').map(p => `${p.trim()} ${SIDEBAR_DURATION_MS}ms ${SIDEBAR_EASE}`).join(', '), '@media (prefers-reduced-motion: reduce)': { transition: 'none' } })

const SETTINGS_PATH = '/dashboard/settings'

export default function Menu({ menuOpen, setMenuOpen, layout, expanded, onToggle, onPeekClose, toggleLabel }: { menuOpen: boolean; setMenuOpen: (open: boolean) => void; layout: SidebarLayout; expanded: boolean; onToggle: () => void; onPeekClose: () => void; toggleLabel: string }) {
  const compact = layout === 'drawer'
  // The rail's expanded state floats over the page: it gets a shadow and closes on a click outside or Esc.
  const floating = layout === 'rail' && expanded
  /** Labels and other wide-only parts fade with the width; they stay in the accessibility tree. */
  const fade = { opacity: expanded ? 1 : 0, ...motion('opacity'), transitionDelay: expanded ? '40ms' : '0ms', whiteSpace: 'nowrap' as const }
  const history = useHistory()
  const { t } = useTranslation()
  // While the tour drives the mobile drawer, its focus trap must not pull focus away from the tour card.
  const tour = useTour()
  const { activeProfile, loginType, managers, saveEnhancedSnapshot, setActiveProfile, switchingNetwork, basketRequests, protocolRequests, certificateRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests, refreshAppWallet } = useContext(WalletContext)
  // Payment requests and saved or kept payments waiting on the open wallet.
  const waiting = usePaymentsWaiting()
  const [profileOpen, setProfileOpen] = useState(false)
  const [profiles, setProfiles] = useState<WalletProfile[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [removeOpen, setRemoveOpen] = useState(false)
  /** Add profile shows its name field in the sheet's foot. */
  const [adding, setAdding] = useState(false)
  // "Add a recovery phrase" (a wallet opened with a private key)
  const [addPhraseOpen, setAddPhraseOpen] = useState(false)
  const [renaming, setRenaming] = useState<{ key: string; id: number[]; name: string } | null>(null)
  /** Manage profiles: hide, show, reorder (and delete, where the wallet allows it), in the same sheet. */
  const [managing, setManaging] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  /** What the last manage action did, for screen readers (the row moves or changes in place). */
  const [announcement, setAnnouncement] = useState('')
  const supportsProfiles = typeof managers.walletManager?.listProfiles === 'function'
  // Phrase wallets keep profile names in the snapshot config, so any of them, Default included, can be renamed.
  const walletManager: unknown = managers.walletManager
  const phraseProfiles = walletManager instanceof MnemonicProfileWalletManager ? walletManager : null

  const mac = isMacPlatform()
  /** Bumped when profiles are added or renamed, to read the list again. */
  const [profilesVersion, setProfilesVersion] = useState(0)
  useEffect(() => {
    const reread = () => setProfilesVersion(version => version + 1)
    window.addEventListener(WALLET_PROFILES_CHANGED_EVENT, reread)
    return () => window.removeEventListener(WALLET_PROFILES_CHANGED_EVENT, reread)
  }, [])
  // The list is kept while the wallet is open (not only while the sheet is): the palette's
  // "Switch to …" commands and the profile shortcuts use it too.
  useEffect(() => {
    if (!profileOpen) { setRenaming(null); setManaging(false); setAnnouncement('') }
    let cancelled = false
    Promise.resolve(supportsProfiles ? managers.walletManager.listProfiles() : activeProfile ? [activeProfile] : []).then(result => {
      if (!cancelled) setProfiles(result || [])
    }).catch(error => { if (profileOpen) toast.error(error.message) })
    return () => { cancelled = true }
  }, [profileOpen, managers.walletManager, activeProfile, supportsProfiles, profilesVersion])

  // Display order and hidden profiles (services/profileOrder.ts): phrase wallets keep them in the
  // snapshot config, others on this computer. The switcher, palette, shortcuts and tray show the
  // visible ones only; Manage profiles shows them all.
  const [layoutVersion, setLayoutVersion] = useState(0)
  const profileLayout = useMemo<ProfileLayout>(() => readProfileLayout(managers.walletManager, profiles), [managers.walletManager, profiles, layoutVersion]) // eslint-disable-line react-hooks/exhaustive-deps
  const activeKey = activeProfile?.identityKey
  const arranged = useMemo(() => arrangeProfiles(profiles, profileLayout), [profiles, profileLayout])
  const visible = useMemo(() => visibleProfiles(profiles, profileLayout, activeKey), [profiles, profileLayout, activeKey])
  const hiddenCount = arranged.length - visible.length
  // Profiles can be deleted only where the wallet supports it (not recovery-phrase profiles, whose
  // index is their derivation path), only the open one (so its balance can be read), never the default.
  const canDeleteProfiles = supportsProfiles && !phraseProfiles && typeof managers.walletManager?.deleteProfile === 'function'
  const isDefaultProfile = (profile?: { id?: number[] }) => !!profile?.id?.length && profile.id.every(x => x === 0)
  // The open profile's own settings (auto-lock, notifications) apply while it is open (utils/profileSettings.ts).
  useEffect(() => { setActiveSettingsProfile(activeKey) }, [activeKey])

  /**
   * Applies a new layout at once, then saves it where this wallet keeps it (phrase wallets: the
   * snapshot, one save after another). Not "busy": the arrows keep focus while it saves.
   */
  const layoutSave = useRef<Promise<void>>(Promise.resolve())
  const updateLayout = (next: ProfileLayout, said: string) => {
    let inSnapshot = false
    try { inSnapshot = saveProfileLayout(managers.walletManager, profiles, next) }
    catch (error) { toast.error((error as Error)?.message || t('profiles_manage_failed')); return }
    setLayoutVersion(version => version + 1)
    setAnnouncement(said)
    window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
    if (!inSnapshot) return
    layoutSave.current = layoutSave.current.then(() => secrets.persistSnapshot(saveEnhancedSnapshot())).catch(error => {
      toast.error((error as Error)?.message || t('profiles_manage_failed'))
    })
  }
  const moveTo = (profile: WalletProfile, delta: number) => {
    const next = moveProfile(profileLayout, profiles, profile.identityKey, delta)
    if (next === profileLayout) return
    const position = arrangeProfiles(profiles, next).findIndex(p => p.identityKey === profile.identityKey) + 1
    updateLayout(next, t('profiles_moved_announce', { name: profile.name, position, count: profiles.length }))
    // Keep focus on the arrow pressed, or on the other one once the row reaches an end.
    const rowId = profile.identityKey.slice(0, 16)
    requestAnimationFrame(() => {
      const pressed = document.getElementById(`profile-move-${delta < 0 ? 'up' : 'down'}-${rowId}`) as HTMLButtonElement | null
      const other = document.getElementById(`profile-move-${delta < 0 ? 'down' : 'up'}-${rowId}`) as HTMLButtonElement | null
      ;(pressed && !pressed.disabled ? pressed : other)?.focus()
    })
  }
  const toggleHidden = (profile: WalletProfile) => {
    const rowId = profile.identityKey.slice(0, 16)
    if (isProfileHidden(profile, profileLayout, activeKey)) updateLayout(showProfile(profileLayout, profiles, profile.identityKey), t('profiles_shown_announce', { name: profile.name }))
    else {
      try { updateLayout(hideProfile(profileLayout, profiles, profile.identityKey, activeKey), t('profiles_hidden_announce', { name: profile.name })) }
      catch (error) { toast.error((error as Error).message === 'last' ? t('profiles_hide_last') : t('profiles_hide_open')); return }
    }
    requestAnimationFrame(() => document.getElementById(`profile-visibility-${rowId}`)?.focus())
  }

  /** Refuses while other work holds the wallet; the background retry of kept direct payments is asked to stop. */
  const assertIdle = () => {
    const blocker = walletChangeBlocker('Finish your current payment or app request before changing or locking the wallet.', switchingNetwork || [basketRequests, protocolRequests, certificateRequests, spendingRequests, groupPermissionRequests, counterpartyPermissionRequests].some(queue => queue.length > 0))
    if (blocker) throw new Error(blocker)
  }
  const switchProfile = async (profile: WalletProfile) => {
    setBusy(true)
    let release: (() => void) | undefined
    let bridgeReady = false
    let profileVerified = false
    try {
      assertIdle()
      release = beginUserWalletOperation()
      setHttpBridgePaused(true)
      await managers.walletManager.switchProfile(profile.id)
      const current = getWalletService().getSnapshot()
      if (!current.wallet || current.lifecycle !== 'ready' || !current.managers.permissionsManager) throw new Error("This profile couldn't be opened. Reopen your saved wallet and try again.")
      const { publicKey } = await current.managers.permissionsManager.getPublicKey({ identityKey: true }, current.adminOriginator)
      if (publicKey !== profile.identityKey) throw new Error("Couldn't verify this profile's identity. App connections stay paused.")
      profileVerified = true
      setActiveProfile(profile)
      await secrets.persistSnapshot(saveEnhancedSnapshot())
      await refreshAppWallet()
      bridgeReady = true
      setProfileOpen(false)
      history.push('/dashboard')
      window.dispatchEvent(new Event('balance-changed'))
      toast.success(t('profiles_switched_toast', { name: profile.name }))
    } catch (error) {
      // A phrase wallet reopens the previous profile after a failed switch; reconnect apps to it.
      if (release && (profileVerified || getWalletService().getSnapshot().lifecycle === 'ready')) {
        try { await refreshAppWallet(); bridgeReady = true }
        catch { toast.error('Apps paused. Reopen the wallet.') }
      }
      toast.error(error.message || "Couldn't switch profiles. Try again.")
    }
    finally { if (release) { if (bridgeReady) setHttpBridgePaused(false); release() }; setBusy(false) }
  }
  // A restored phrase found a wallet opened with a private key in its message box (keyBackup.ts).
  useEffect(() => {
    const restored = () => { toast.success(t('imported_keys_restored')); window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT)) }
    window.addEventListener('imported-keys-restored', restored)
    return () => window.removeEventListener('imported-keys-restored', restored)
  }, [t])
  /**
   * A wallet opened with a private key gets a recovery phrase and stays open as the first profile.
   * Apps pause while the wallet reopens under the phrase, as for a profile switch.
   */
  const addRecoveryPhrase = async (phrase: string) => {
    let release: (() => void) | undefined
    let bridgeReady = false
    try {
      assertIdle()
      release = beginUserWalletOperation()
      setHttpBridgePaused(true)
      await getWalletService().upgradeToRecoveryPhrase(phrase)
      // Backed up: the open wallet (its key now travels with the phrase) and the phrase's own.
      try { for (const profile of getWalletService().getSnapshot().managers.walletManager?.listProfiles?.() ?? []) markWalletBackedUp(profile.id) } catch { /* a reminder at worst */ }
      await refreshAppWallet()
      bridgeReady = true
      window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
    } finally { if (release) { if (bridgeReady || getWalletService().getSnapshot().lifecycle === 'ready') setHttpBridgePaused(false); release() } }
  }
  const createProfile = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    let release: (() => void) | undefined
    let bridgeReady = false
    try {
      assertIdle()
      release = beginUserWalletOperation()
      setHttpBridgePaused(true)
      await managers.walletManager.addProfile(name.trim())
      await secrets.persistSnapshot(saveEnhancedSnapshot())
      await refreshAppWallet()
      bridgeReady = true
      setProfiles(await managers.walletManager.listProfiles())
      window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
      toast.success(t('profiles_added_toast', { name: name.trim() }))
      setName('')
    } catch (error) {
      if (release) {
        try { await refreshAppWallet(); bridgeReady = true }
        catch { toast.error('Apps paused. Reopen the wallet.') }
      }
      toast.error(error.message || "Couldn't create the profile. Try again.")
    }
    finally { if (release) { if (bridgeReady) setHttpBridgePaused(false); release() }; setBusy(false) }
  }
  const renameProfile = async () => {
    if (!phraseProfiles || !renaming?.name.trim() || busy) return
    setBusy(true)
    try {
      await phraseProfiles.renameProfile(renaming.id, renaming.name)
      await secrets.persistSnapshot(saveEnhancedSnapshot())
      const updated: WalletProfile[] = await managers.walletManager.listProfiles()
      setProfiles(updated)
      const renamed = updated.find(p => p.identityKey === activeProfile?.identityKey)
      if (renamed && renamed.name !== activeProfile.name) setActiveProfile({ ...activeProfile, name: renamed.name })
      window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
      setRenaming(null)
    } catch (error) {
      toast.error(error.message || "Couldn't rename the profile")
    }
    finally { setBusy(false) }
  }
  /**
   * Deletes the open profile (WAB / advanced wallets only; DeleteProfileDialog has checked it holds
   * no money and the name was typed). The toolkit opens the default profile first, so this then does
   * what a switch does: checks the new wallet, saves the snapshot and reconnects apps.
   */
  const deleteOpenProfile = async () => {
    const manager: any = managers.walletManager
    const target = activeProfile
    if (!canDeleteProfiles || !target) throw new Error(t('profiles_delete_failed'))
    if (isDefaultProfile(target)) throw new Error(t('profiles_delete_default'))
    setBusy(true)
    let release: (() => void) | undefined
    let bridgeReady = false
    let verified = false
    try {
      assertIdle()
      release = beginUserWalletOperation()
      setHttpBridgePaused(true)
      await manager.deleteProfile(target.id)
      const list: WalletProfile[] = await manager.listProfiles()
      const opened = list.find(profile => profile.active)
      const current = getWalletService().getSnapshot()
      if (!opened || !current.wallet || current.lifecycle !== 'ready' || !current.managers.permissionsManager) throw new Error("This profile couldn't be opened. Reopen your saved wallet and try again.")
      const { publicKey } = await current.managers.permissionsManager.getPublicKey({ identityKey: true }, current.adminOriginator)
      if (publicKey !== opened.identityKey) throw new Error("Couldn't verify this profile's identity. App connections stay paused.")
      verified = true
      setActiveProfile(opened)
      await secrets.persistSnapshot(saveEnhancedSnapshot())
      await refreshAppWallet()
      bridgeReady = true
      // What this computer kept for the deleted profile goes with it.
      forgetProfileOverrides(target.identityKey)
      saveProfileLayout(manager, list, pruneProfileLayout(profileLayout, list))
      setProfiles(list)
      window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
      window.dispatchEvent(new Event('balance-changed'))
      setManaging(false)
      history.push('/dashboard')
      toast.success(t('profiles_deleted_toast', { name: target.name }))
    } catch (error) {
      if (release && (verified || getWalletService().getSnapshot().lifecycle === 'ready')) {
        try { await refreshAppWallet(); bridgeReady = true }
        catch { toast.error('Apps paused. Reopen the wallet.') }
      }
      throw error
    }
    finally { if (release) { if (bridgeReady) setHttpBridgePaused(false); release() }; setBusy(false) }
  }

  /**
   * `auto` from the idle timer (shell/useAutoLock.ts): if the wallet is busy it stays open without
   * an error toast, and the timer asks again later. A lock that started and then failed still says so.
   */
  const lockWallet = async ({ auto = false }: LockWalletDetail = {}) => {
    setBusy(true)
    let release: (() => void) | undefined
    try {
      assertIdle()
      release = beginUserWalletOperation()
      setHttpBridgePaused(true)
      await secrets.persistSnapshot(saveEnhancedSnapshot())
      await secrets.lockVault()
      window.location.reload()
    } catch (error) {
      if (release) { setHttpBridgePaused(false); release() }
      if (!auto || release) toast.error(error.message || "Couldn't lock the wallet. Try again.")
      setBusy(false)
    }
  }

  // "Lock wallet" and "Wallet profiles" in the command palette run the same code as this menu,
  // and, like its Lock button, not while a profile switch or lock is already under way. So do
  // Cmd/Ctrl+L, File → Lock wallet and the idle timer, through LOCK_WALLET_EVENT.
  const palette = {
    lockWallet: (detail?: LockWalletDetail) => { if (!busy) void lockWallet(detail) },
    openProfiles: () => setProfileOpen(true),
    // "Switch to <profile>" and its shortcut: the sheet's own switch (checks, snapshot, app bridge).
    switchTo: (profile: WalletProfile) => { if (!busy && !profile.active) void switchProfile(profile) },
    profiles: visible, profileOpen, activeIdentityKey: activeProfile?.identityKey,
  }
  const actions = useRef(palette)
  actions.current = palette
  useEffect(() => registerCommands('wallet-menu', [
    { id: 'wallet.profiles', section: 'wallet', title: t('cmd_profiles'), subtitle: activeProfile?.name, icon: PersonCircleOutlineIcon, keywords: ['profile', 'switch', 'identity', 'account'], perform: () => actions.current.openProfiles() },
    { id: 'wallet.lock', section: 'wallet', title: t('cmd_lock'), icon: LockClosedOutlineIcon, shortcut: 'mod+L', keywords: ['lock', 'sign out', 'log out', 'close'], perform: () => actions.current.lockWallet() },
  ]), [t, activeProfile?.name])
  // "Switch to <profile>" for every other profile, with ⌃1–⌃9 (Alt+1–9 off macOS) by list position.
  useEffect(() => {
    if (!supportsProfiles) return
    // Hidden profiles get no "Switch to" command and no shortcut.
    return registerCommands('wallet-profiles', buildProfileCommands(visible, {
      mac, activeIdentityKey: activeProfile?.identityKey, icon: PersonCircleOutlineIcon,
      title: profileName => t('idprof_switch_to', { name: profileName }),
      perform: profile => actions.current.switchTo(profile as WalletProfile),
    }))
  }, [visible, supportsProfiles, activeProfile?.identityKey, mac, t])
  // The profile shortcuts themselves: from anywhere in the wallet, but not over another sheet or
  // dialog (the profiles sheet is fine: its rows show the keys).
  useEffect(() => {
    if (!supportsProfiles) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      const index = matchProfileShortcut(event, mac)
      if (index === null) return
      if (hasOpenOverlay() && !actions.current.profileOpen) return
      const profile = profileForShortcut(actions.current.profiles, index, actions.current.activeIdentityKey)
      if (!profile) return
      event.preventDefault()
      actions.current.switchTo(profile as WalletProfile)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [supportsProfiles, mac])
  useEffect(() => {
    const onLock = (event: Event) => actions.current.lockWallet((event as CustomEvent<LockWalletDetail>).detail || {})
    window.addEventListener(LOCK_WALLET_EVENT, onLock)
    return () => window.removeEventListener(LOCK_WALLET_EVENT, onLock)
  }, [])
  // Wallet settings → Switch profile opens this menu's profiles sheet.
  useEffect(() => {
    const onOpenProfiles = () => actions.current.openProfiles()
    window.addEventListener(OPEN_WALLET_PROFILES_EVENT, onOpenProfiles)
    return () => window.removeEventListener(OPEN_WALLET_PROFILES_EVENT, onOpenProfiles)
  }, [])
  // The lock screen greets the open profile by name (never its key). Removing the wallet clears
  // local storage, this entry included; no profile (mid-removal) leaves it alone.
  useEffect(() => { rememberLockScreenProfileName(activeProfile?.name) }, [activeProfile?.name])
  // …and shows it in its colour (services/walletColors.ts): the name and colour only, never the key.
  useEffect(() => {
    if (!activeProfile?.identityKey) return
    const remember = () => rememberLastOpenProfileColor(activeProfile.name, readProfileColor(activeProfile.identityKey))
    remember()
    window.addEventListener(WALLET_COLOR_CHANGED_EVENT, remember)
    return () => window.removeEventListener(WALLET_COLOR_CHANGED_EVENT, remember)
  }, [activeProfile?.name, activeProfile?.identityKey])
  // Whether there is more than one profile to open, hidden ones aside (only that fact, for the lock screen's offer).
  useEffect(() => {
    if (!supportsProfiles) { rememberLockScreenHasProfiles(false); return }
    rememberLockScreenHasProfiles(visible.length > 1)
  }, [supportsProfiles, visible.length])
  // "Open a different profile" on the lock screen: the Profiles sheet, as soon as the wallet is open.
  useEffect(() => { if (activeProfile && takeProfilesAfterUnlock()) setProfileOpen(true) }, [activeProfile?.identityKey]) // eslint-disable-line react-hooks/exhaustive-deps

  /** One page in the sidebar (the same row up top and for Settings at the bottom). */
  const navItem = ({ id, labelKey, path, icon: Icon, exact, shortcut }: (typeof items)[number]) => <ListItem key={path} disablePadding><ShortcutTooltip shortcut={shortcut} placement="right"><ListItemButton data-tour={`nav-${id}`} component={NavLink} exact={exact} to={path} activeClassName="wallet-nav-active" onClick={() => { setMenuOpen(false); if (floating) onPeekClose() }} sx={{ borderRadius: 2.5, my: 0.25, py: 1, px: 1.5, minHeight: 40, color: 'text.secondary', overflow: 'hidden', transition: 'background-color 120ms ease, color 120ms ease', '& .MuiListItemIcon-root': { color: 'inherit', transition: 'inherit' }, '&:hover': { bgcolor: theme => alpha(theme.palette.text.primary, 0.04), color: 'text.primary' }, '&:active': { bgcolor: theme => alpha(theme.palette.text.primary, 0.08) }, '&.Mui-focusVisible': { bgcolor: theme => alpha(theme.palette.text.primary, 0.06), outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 }, /* Current page: a soft fill and heavier label (NavLink also sets aria-current), no edge accent. */ '&.wallet-nav-active': { bgcolor: 'transparent', color: 'text.primary', '& .MuiListItemText-primary': { fontWeight: 600 } }, '&.wallet-nav-active:hover': { bgcolor: theme => alpha(theme.palette.text.primary, 0.02) } }}>
          <ListItemIcon sx={{ minWidth: 38, color: 'inherit', position: 'relative' }}><Icon sx={{ fontSize: 21 }} />
            {/* On the rail the count has no room: a dot on the icon stands in for it. */}
            {path === '/dashboard/payments' && waiting > 0 && <Box component="span" aria-hidden="true" sx={{ position: 'absolute', top: -2, left: 15, width: 9, height: 9, borderRadius: '50%', bgcolor: theme => theme.tokens.warning, boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}`, opacity: expanded ? 0 : 1, ...motion('opacity') }} />}
          </ListItemIcon>
          <ListItemText primary={t(labelKey)} sx={fade} />
          {/* Named "Payments, 2 waiting": the count is read from the hidden text, not the pill. */}
          {path === '/dashboard/payments' && waiting > 0 && <>
            <Box component="span" sx={visuallyHidden}>, {t('nav_badge_waiting', { count: waiting })}</Box>
            <Box component="span" aria-hidden="true" sx={{ ml: 1, minWidth: 22, height: 22, px: 0.75, borderRadius: 11, display: 'inline-grid', placeItems: 'center', flexShrink: 0, typography: 'caption', fontWeight: 600, lineHeight: 1, fontVariantNumeric: 'tabular-nums', bgcolor: theme => theme.tokens.warning, color: theme => theme.tokens.textOnAccent, ...fade }}>{waiting > 99 ? '99+' : waiting}</Box>
          </>}
        </ListItemButton></ShortcutTooltip></ListItem>

  // The sliding pill follows the current page's row: measured after each navigation and resize.
  const location = useLocation()
  const [navEl, setNavEl] = useState<HTMLElement | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  navRef.current = navEl
  const [pill, setPill] = useState<{ top: number; left: number; width: number; height: number; visible: boolean; animate: boolean } | null>(null)
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const place = (animate: boolean) => {
      const row = nav.querySelector<HTMLElement>('.wallet-nav-active')
      if (!row) { setPill(current => current ? { ...current, visible: false } : null); return }
      const box = nav.getBoundingClientRect(), r = row.getBoundingClientRect()
      setPill(current => ({ top: r.top - box.top, left: r.left - box.left, width: r.width, height: r.height, visible: true, animate: animate && !!current?.visible }))
    }
    place(true)
    const observer = new ResizeObserver(() => place(false))
    observer.observe(nav)
    return () => observer.disconnect()
  }, [location.pathname, expanded, menuOpen, compact, navEl])

  const shortcuts = profileShortcuts(visible, mac)

  return <>
    <ClickAwayListener onClickAway={event => { if (floating && !(event.target as Element)?.closest?.('[aria-controls="app-sidebar"]')) onPeekClose() }} mouseEvent={floating ? 'onMouseDown' : false} touchEvent={floating ? 'onTouchStart' : false}>
    <Drawer open={compact ? menuOpen : true} onClose={() => setMenuOpen(false)} variant={compact ? 'temporary' : 'permanent'} ModalProps={{ disableEnforceFocus: tour.active, disableAutoFocus: tour.active }}
      PaperProps={{ id: 'app-sidebar', ...(compact ? { role: 'dialog', 'aria-modal': true, 'aria-label': t('a11y_nav_label') } : {}) } as any}
      sx={{ width: 0, flexShrink: 0, '& .MuiDrawer-paper': { top: 0, height: 'calc(100% - var(--announcement-height, 0px))', width: expanded ? SIDEBAR_WIDTH : SIDEBAR_RAIL_WIDTH, overflowX: 'hidden', borderRight: 0, bgcolor: theme => (floating || compact ? theme.palette.background.paper : theme.tokens.sidebar), boxShadow: floating ? theme => (theme.palette.mode === 'dark' ? '0 24px 64px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.06)' : '0 24px 64px rgba(0, 0, 0, 0.16)') : 'none', ...motion('width, box-shadow') } }}>
      {/* Logo and nav icons keep their place as the width changes; only the words fade. */}
      {/* On macOS the traffic lights sit in this corner: keep it clear, and let the window be dragged from here. */}
      <Box sx={{ pl: '15px', pr: 2, pt: macWindowChrome ? `${TRAFFIC_LIGHT_INSET}px` : 3, pb: 2, display: 'flex', alignItems: 'center', gap: 1.25, minHeight: macWindowChrome ? 96 + TRAFFIC_LIGHT_INSET - 24 : 96, ...dragRegion }}>
        {/* The logo is the sidebar's toggle (Cmd/Ctrl+B too): collapse it to the rail, or expand it. */}
        <IconButton aria-label={toggleLabel} aria-keyshortcuts="Meta+B Control+B" aria-expanded={expanded} aria-controls="app-sidebar" onClick={compact ? () => setMenuOpen(false) : onToggle}
          sx={{ width: 38, height: 38, p: 0, flexShrink: 0, color: 'primary.main', borderRadius: 2.5, '&:hover': { bgcolor: theme => alpha(theme.palette.text.primary, 0.06) } }}><AppLogo size={34} color="currentColor" /></IconButton>
        <Typography variant="h5" component="p" sx={fade}>BSV Browser</Typography>
        {compact && <IconButton aria-label={t('sidebar_close')} size="small" onClick={() => setMenuOpen(false)} sx={{ ml: 'auto' }}><CloseIcon fontSize="small" /></IconButton>}
      </Box>
      {/* NavLink marks the current page with aria-current="page" (WCAG 1.3.1, 4.1.2). */}
      <Box component="nav" ref={setNavEl} aria-label={t('a11y_nav_label')} sx={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* The current page's pill: one shape that glides to the page you pick (as the pill tabs do),
          drawn under the rows. Still under reduced motion. */}
      {pill && <Box aria-hidden="true" sx={theme => ({ position: 'absolute', left: pill.left, top: pill.top, width: pill.width, height: pill.height, borderRadius: 2.5, pointerEvents: 'none',
        // Light mode: the current page lifts lighter than the grey sidebar (white, hairline shadow), as
        // macOS sidebars do; on a white floating sidebar, and in dark mode, it's a tint instead.
        ...(theme.palette.mode === 'light' && !(floating || compact)
          ? { bgcolor: theme.tokens.surfaceRaised, boxShadow: '0 1px 3px rgba(0, 0, 0, 0.10), 0 0 0 0.5px rgba(0, 0, 0, 0.05)' }
          : { bgcolor: alpha(theme.palette.text.primary, 0.07) }),
        opacity: pill.visible ? 1 : 0,
        transition: pill.animate ? 'top 260ms cubic-bezier(0.32, 0.72, 0, 1), height 260ms cubic-bezier(0.32, 0.72, 0, 1), width 200ms ease, opacity 150ms ease' : 'none',
        '@media (prefers-reduced-motion: reduce)': { transition: 'opacity 150ms ease' } })} />}
      {/* Rows use the theme's list-row text (body 17/24); the current page's label is semibold. */}
      <List sx={{ position: 'relative', px: 1.5, pt: 1 }}>
        {items.filter(item => item.path !== SETTINGS_PATH).map(navItem)}
      </List>
      {/* Settings sits at the bottom. */}
      <List sx={{ position: 'relative', px: 1.5, mt: 'auto', pb: 1.5 }}>{items.filter(item => item.path === SETTINGS_PATH).map(navItem)}</List>
      </Box>
      {/* The wallet profile lives in the header (top right), so the sidebar ends with Settings. */}
      {/* The edge is a handle too, as in shadcn/ui: click it to collapse or expand. Mouse only;
          the header button and Cmd/Ctrl+B do the same from the keyboard. */}
      {!compact && <Box component="button" type="button" tabIndex={-1} aria-hidden="true" title={expanded ? t('sidebar_collapse') : t('sidebar_expand')} onClick={onToggle}
        sx={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: 10, p: 0, border: 0, bgcolor: 'transparent', cursor: expanded ? 'w-resize' : 'e-resize', '&::after': { content: '""', position: 'absolute', top: 0, bottom: 0, right: 0, width: 2, bgcolor: 'transparent', transition: 'background-color 150ms ease' }, '&:hover::after': { bgcolor: 'divider' } }} />}
    </Drawer>
    </ClickAwayListener>
    {/* Profiles, as Phantom's account switcher: pick one to switch (the sheet closes), the open one
        marked; Add profile at the foot. No Done: × and Esc close it. Lock and Remove live in
        Settings and Wallet settings. */}
    <BottomSheet open={profileOpen} onClose={() => { setProfileOpen(false); setAdding(false) }} busy={busy} width="xs"
      title={managing ? t('profiles_manage_title') : t('profiles_title')}
      description={managing ? t('profiles_manage_hint') : supportsProfiles ? t('profiles_hint') : undefined}
      onBack={managing ? () => setManaging(false) : undefined}
      actions={managing ? <Button size="large" variant="contained" fullWidth onClick={() => setManaging(false)}>{t('profiles_manage_done')}</Button> : supportsProfiles ? (adding
        ? <Box component="form" onSubmit={event => { event.preventDefault(); void createProfile().then(() => setAdding(false)) }} sx={{ display: 'flex', gap: 1, width: '100%' }}>
            <TextField size="small" label={t('profiles_new_name')} value={name} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setAdding(false) } }} autoFocus fullWidth disabled={busy} inputProps={{ maxLength: 60 }} />
            <Button type="submit" variant="contained" disabled={!name.trim() || busy} sx={{ flexShrink: 0 }}>{t('profiles_add_button')}</Button>
          </Box>
        : <Button size="large" variant="outlined" fullWidth startIcon={<AddIcon />} onClick={() => setAdding(true)} disabled={busy}>{t('profiles_add')}</Button>) : undefined}>
        {/* What the last hide, show or move did, for screen readers. */}
        <Box role="status" aria-live="polite" sx={visuallyHidden}>{announcement}</Box>
        {managing ? <>
          <List disablePadding aria-label={t('profiles_manage_title')} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>{arranged.map((profile, index) => {
            const rowId = profile.identityKey.slice(0, 16)
            const hidden = isProfileHidden(profile, profileLayout, activeKey)
            const refusal = hidden ? null : hideRefusal(profiles, profileLayout, profile.identityKey, activeKey)
            const deletable = canDeleteProfiles && profile.active && !isDefaultProfile(profile)
            return <ListItem key={profile.id.join(',')} disablePadding sx={{ gap: 1, py: 0.75, px: 1, borderRadius: 2 }}>
              <Box sx={{ opacity: hidden ? 0.55 : 1, display: 'flex' }}><WalletAvatar name={profile.name} identityKey={profile.identityKey} size={36} /></Box>
              <ListItemText primary={profile.name} primaryTypographyProps={{ fontWeight: profile.active ? 600 : 500, noWrap: true, title: profile.name, color: hidden ? 'text.secondary' : 'text.primary' }}
                secondary={profile.active ? t('profiles_manage_open') : hidden ? t('profiles_manage_hidden') : undefined} sx={{ minWidth: 0 }} />
              <Stack direction="row" alignItems="center" gap={0} sx={{ flexShrink: 0 }}>
                <Tooltip title={t('profiles_move_up', { name: profile.name })}><span><IconButton id={`profile-move-up-${rowId}`} size="small" aria-label={t('profiles_move_up', { name: profile.name })} disabled={busy || index === 0} onClick={() => moveTo(profile, -1)} sx={{ color: 'text.secondary' }}><ArrowUpIcon fontSize="small" /></IconButton></span></Tooltip>
                <Tooltip title={t('profiles_move_down', { name: profile.name })}><span><IconButton id={`profile-move-down-${rowId}`} size="small" aria-label={t('profiles_move_down', { name: profile.name })} disabled={busy || index === arranged.length - 1} onClick={() => moveTo(profile, 1)} sx={{ color: 'text.secondary' }}><ArrowDownIcon fontSize="small" /></IconButton></span></Tooltip>
                {/* The open profile and the last visible one can't be hidden: no button; the note below says why. */}
                {(hidden || !refusal) && <Tooltip title={hidden ? t('profiles_show', { name: profile.name }) : t('profiles_hide', { name: profile.name })}><IconButton id={`profile-visibility-${rowId}`} size="small" aria-label={hidden ? t('profiles_show', { name: profile.name }) : t('profiles_hide', { name: profile.name })} disabled={busy} onClick={() => toggleHidden(profile)} sx={{ color: 'text.secondary' }}>{hidden ? <EyeOutlineIcon fontSize="small" /> : <EyeOffOutlineIcon fontSize="small" />}</IconButton></Tooltip>}
                {deletable && <Tooltip title={t('profiles_delete', { name: profile.name })}><IconButton size="small" aria-label={t('profiles_delete', { name: profile.name })} aria-haspopup="dialog" disabled={busy} onClick={() => setDeleteOpen(true)} sx={{ color: 'error.main' }}><TrashOutlineIcon fontSize="small" /></IconButton></Tooltip>}
              </Stack>
            </ListItem>
          })}</List>
          {/* Plain words on what hiding (and deleting) means for this kind of wallet. */}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5, px: 0.5, textAlign: 'center', textWrap: 'balance' }}>
            {phraseProfiles ? t('profiles_manage_phrase_note') : canDeleteProfiles ? t('profiles_manage_delete_note') : t('profiles_manage_hide_note')}
          </Typography>
        </> : <>
        <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>{visible.map((profile, index) => {
          const key = profile.id.join(',')
          // The other profiles show their switch shortcut (⌃1–⌃9 by position; the open one has nothing to switch to).
          const shortcut = supportsProfiles && !profile.active ? shortcuts[index] : undefined
          if (renaming?.key === key) return <ListItem key={key} disablePadding sx={{ py: 0.5 }}>
            <Box component="form" onSubmit={event => { event.preventDefault(); void renameProfile() }} sx={{ display: 'flex', gap: 0.5, alignItems: 'center', width: '100%' }}>
              {/* Escape cancels the rename instead of closing the sheet. */}
              <TextField size="small" label={t('profiles_new_name')} value={renaming.name} onChange={event => setRenaming({ ...renaming, name: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null) } }} autoFocus fullWidth disabled={busy} inputProps={{ maxLength: 60 }} />
              <IconButton type="submit" aria-label={t('wallet_rename_save')} disabled={!renaming.name.trim() || busy}><CheckmarkIcon /></IconButton>
              <IconButton aria-label={t('wallet_rename_cancel')} onClick={() => setRenaming(null)} disabled={busy}><CloseIcon /></IconButton>
            </Box>
          </ListItem>
          // At the row's end: rename (recovery-phrase profiles), this wallet's settings (the open one), and its check.
          const tools = (phraseProfiles ? 1 : 0) + (profile.active ? 1 : 0)
          return <ListItem key={key} disablePadding secondaryAction={(phraseProfiles || profile.active) && <Stack direction="row" alignItems="center" gap={0.25}>
              {phraseProfiles && <IconButton aria-label={t('profiles_rename', { name: profile.name })} disabled={busy} onClick={() => setRenaming({ key, id: profile.id, name: profile.name })} sx={{ color: 'text.secondary' }}><PencilOutlineIcon fontSize="small" /></IconButton>}
              {profile.active && <Tooltip title={t('wallet_settings_title')}><IconButton aria-label={t('wallet_settings_title')} disabled={busy} onClick={() => { setProfileOpen(false); setMenuOpen(false); history.push('/dashboard/wallet-settings') }} sx={{ color: 'text.secondary' }}><SettingsOutlineIcon sx={{ fontSize: 20 }} /></IconButton></Tooltip>}
              {profile.active && <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 26, color: 'text.primary', ml: 0.5 } /* ink disc, its check cut out: white with a dark check in dark mode, black with a light check in light */} />}
            </Stack>} sx={{ '& .MuiListItemSecondaryAction-root': { right: 12 } }}>
            <ListItemButton aria-current={profile.active ? 'true' : undefined} aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut, mac) : undefined} disabled={busy} onClick={() => profile.active ? setProfileOpen(false) : void switchProfile(profile)}
              sx={{ borderRadius: 2, gap: 1.5, py: 1, pr: 2 + tools * 5 + (profile.active ? 3.5 : 0), ...(profile.active ? { bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } } : {}) }}>
              <WalletAvatar name={profile.name} identityKey={profile.identityKey} size={40} />
              <ListItemText primary={profile.name} primaryTypographyProps={{ fontWeight: profile.active ? 600 : 500, noWrap: true }} secondary={`${profile.identityKey?.slice(0, 8)}…${profile.identityKey?.slice(-6)}`} secondaryTypographyProps={{ title: profile.identityKey, sx: { fontFamily: theme => theme.fonts.mono } }} />
              {shortcut && <ShortcutKeys shortcut={shortcut} />}
            </ListItemButton>
          </ListItem>
        })}</List>
        {/* Manage profiles: hide, show again, reorder (and delete, where the wallet allows it). */}
        {supportsProfiles && profiles.length > 1 && <Button size="small" startIcon={<EyeOffOutlineIcon />} onClick={() => { setAdding(false); setRenaming(null); setManaging(true) }} disabled={busy} sx={{ mt: 1, color: 'text.secondary' }}>
          {hiddenCount > 0 ? t('profiles_manage_with_hidden', { count: hiddenCount }) : t('profiles_manage')}
        </Button>}
        {/* A single-key wallet can't derive more identities: say why there is no Add profile rather than hide it silently. */}
        {/* "recovery phrase" leads to Back up, where this wallet's phrase or key is shown and copied. (The tag is <backup>, not <link>: the translation parser treats <link> as an empty HTML element.) */}
        {!supportsProfiles && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, px: 2, fontSize: 12, textAlign: 'center', textWrap: 'balance' }}>
          <Trans i18nKey="profiles_single_key_note" components={{ backup: <Box component={RouterLink} to="/dashboard/settings/backup" onClick={() => { setProfileOpen(false); setMenuOpen(false) }}
            sx={{ color: 'text.primary', fontWeight: 600, textDecoration: 'underline', textDecorationColor: theme => theme.tokens.separator, textUnderlineOffset: 3, borderRadius: 0.5, '&:hover': { textDecorationColor: 'currentColor' }, '&:focus-visible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }} /> }} />
        </Typography>}
        {/* A wallet opened with a private key can add a phrase: it stays, and profiles come from the phrase. */}
        {!supportsProfiles && loginType === 'direct-key' && <Button variant="contained" onClick={() => setAddPhraseOpen(true)} disabled={busy} sx={{ display: 'flex', mx: 'auto', mt: 1.5, borderRadius: 999, px: 2.5 }}>{t('addphrase_button')}</Button>}
        {supportsProfiles && loginType === 'mnemonic' && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5, px: 0.5, textAlign: 'center', textWrap: 'balance' }}>{t('profiles_phrase_note')}</Typography>}
        </>}
    </BottomSheet>
    <AddPhraseSheet open={addPhraseOpen} onClose={() => setAddPhraseOpen(false)} onConfirm={addRecoveryPhrase}
      onAddProfile={() => { setAddPhraseOpen(false); setManaging(false); setRenaming(null); setAdding(true); setProfileOpen(true) }} />
    <RemoveWalletDialog open={removeOpen} onClose={() => setRemoveOpen(false)} />
    {canDeleteProfiles && <DeleteProfileDialog open={deleteOpen} name={activeProfile?.name || ''} onClose={() => setDeleteOpen(false)} onDelete={deleteOpenProfile} />}
  </>
}
