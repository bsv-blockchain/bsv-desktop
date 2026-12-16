/**
 * Wallet settings: what belongs to the open wallet (its profile, backup, identity, message box,
 * storage and app permissions), apart from Settings, which hold for every wallet on this device.
 * Same grouped cards and rows as Settings (Settings/settingsRows.tsx): safety first, then who you
 * are, then payments, the rarely visited advanced pages, and removing the wallet last of all.
 */
import { useContext, useMemo, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, IconButton, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../../WalletContext'
import RemoveWalletDialog from '../../../components/RemoveWalletDialog'
import LeaveTryOutDialog from '../../../components/LeaveTryOutDialog'
import TryOutChip from '../../../components/tryout/TryOutChip'
import { isTryOutWallet } from '../../../services/walletCheck/tryOutMarker'
import CopyButton from '../../../components/CopyButton'
import WalletAvatar from '../../../components/WalletAvatar'
import ProfileColorPicker from './ProfileColorPicker'
import { ProfileAutoLockControl, ProfileNotificationsControl } from './ProfileOverrides'
import { getWalletBackupTime } from '../../../services/walletCheck/backupMarker'
import { ChatbubbleOutlineIcon, CloudUploadOutlineIcon, IdCardOutlineIcon, PeopleOutlineIcon, PersonCircleOutlineIcon, ShieldCheckmarkOutlineIcon, OptionsOutlineIcon, PhonePortraitOutlineIcon } from '../../../components/icons'
import { usePageCommands } from '../../../components/shell/commands'
import { parseBackupTime } from '../Settings/settingsHub'
import { SettingsSection, shortKey, TONAL_BUTTON_SX, type SectionSpec } from '../Settings/settingsRows'
import { useFocusTarget } from '../Settings/useFocusTarget'
import { OPEN_WALLET_PROFILES_EVENT } from '../../../navigation/sidebarState'
import { MAX_PROFILE_NAME_LENGTH, MnemonicProfileWalletManager } from '../../../services/MnemonicProfileWalletManager'
import * as secrets from '../../../services/secrets'
import { writeWalletLabel } from '../../../services/walletLabels'
import { toast } from '../../../utils/toast'
import { CheckmarkIcon, CloseIcon, PencilOutlineIcon } from '../../../components/icons'

const networks = { main: 'Mainnet', test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }

/** The wallet part of the advanced page, opened at one of its sections. */
const advanced = (section: string) => `/dashboard/wallet-settings/advanced#${section}`

export default function WalletSettings() {
  const { chain, useRemoteStorage, activeProfile, managers, setActiveProfile, saveEnhancedSnapshot } = useContext(WalletContext)
  // Renaming the wallet: recovery-phrase profiles in the wallet itself, others on this computer.
  const [renaming, setRenaming] = useState<string | null>(null)
  const [savingName, setSavingName] = useState(false)
  const saveName = async () => {
    const name = (renaming ?? '').trim().slice(0, 60)
    if (!activeProfile || !name || savingName) return
    if (name === activeProfile.name) { setRenaming(null); return }
    setSavingName(true)
    try {
      const manager = managers.walletManager as unknown
      let saved = name
      if (manager instanceof MnemonicProfileWalletManager) {
        await manager.renameProfile(activeProfile.id, name)
        await secrets.persistSnapshot(saveEnhancedSnapshot())
        // The profile keeps at most 24 characters, as on the phone.
        saved = manager.listProfiles().find(p => p.identityKey === activeProfile.identityKey)?.name || name
      } else writeWalletLabel(activeProfile.identityKey, name)
      setActiveProfile({ ...activeProfile, name: saved })
      setRenaming(null)
      toast.success(t('wallet_renamed_toast', { name: saved }))
    } catch (error) { toast.error((error as Error)?.message || t('wallet_rename_failed')) } finally { setSavingName(false) }
  }
  const { t } = useTranslation()
  const history = useHistory()
  const [removeOpen, setRemoveOpen] = useState(false)
  // A try-out wallet that isn't backed up yet: a light "Start over" back to the welcome screen.
  const [leaveOpen, setLeaveOpen] = useState(false)
  const tryOut = isTryOutWallet(activeProfile?.id) && !(activeProfile?.id?.length && getWalletBackupTime(activeProfile.id))
  const networkName = networks[chain] || chain
  const storageLabel = useRemoteStorage ? t('settings_v2_storage_remote') : t('settings_v2_storage_local')
  const profileName = activeProfile?.name || t('home_my_wallet')
  const identityKey = activeProfile?.identityKey || ''
  const openProfiles = () => window.dispatchEvent(new CustomEvent(OPEN_WALLET_PROFILES_EVENT))
  // ?focus=wallet-rename (from Settings search): land on that control.
  useFocusTarget()

  // Read when the page opens: backing up happens on the backup page, so returning re-reads it.
  const backedUp = useMemo(() => parseBackupTime(activeProfile?.id?.length ? getWalletBackupTime(activeProfile.id) : null) !== null, [activeProfile?.id])

  usePageCommands('wallet-settings', [
    { id: 'wallet-settings.profiles', title: t('wallet_settings_switch_profile'), subtitle: profileName, section: 'page', icon: PersonCircleOutlineIcon, keywords: ['profile', 'switch', 'account'], perform: openProfiles },
    { id: 'wallet-settings.backup', title: t('cmd_go_backup'), section: 'page', icon: ShieldCheckmarkOutlineIcon, keywords: ['recovery', 'phrase'], perform: () => history.push('/dashboard/settings/backup') },
    { id: 'wallet-settings.wallet-data', title: t('cmd_go_wallet_data'), section: 'page', icon: CloudUploadOutlineIcon, keywords: ['export', 'import'], perform: () => history.push('/recovery/wallet-data') },
    { id: 'wallet-settings.identity', title: t('cmd_go_identity'), section: 'page', icon: IdCardOutlineIcon, keywords: ['certificates'], perform: () => history.push('/dashboard/settings/identity') },
    { id: 'wallet-settings.trust', title: t('cmd_go_trust'), section: 'page', icon: PeopleOutlineIcon, keywords: ['certifiers'], perform: () => history.push('/dashboard/settings/trust') },
    { id: 'wallet-settings.message-box', title: t('msgbox_title'), section: 'page', icon: ChatbubbleOutlineIcon, keywords: ['inbox', 'messages'], perform: () => history.push(advanced('message-box')) },
    { id: 'wallet-settings.devices', title: t('copy_to_phone'), section: 'page', icon: PhonePortraitOutlineIcon, keywords: ['phone', 'mobile', 'copy', 'device', 'transfer', 'qr'], perform: () => history.push('/dashboard/settings/devices') },
    { id: 'wallet-settings.advanced', title: t('wallet_settings_advanced_title'), section: 'page', icon: OptionsOutlineIcon, keywords: ['storage', 'backup server', 'permissions', 'diagnosis', 'troubleshoot'], perform: () => history.push('/dashboard/wallet-settings/advanced') },
  ], [t, history, profileName])

  // `text` keeps the rows' keywords alongside Settings' (the hub's search points here).
  const sections: SectionSpec[] = [
    { id: 'wallet-backup', title: t('wallet_settings_section_backup'), rows: [
      { kind: 'link', id: 'backup', to: '/dashboard/settings/backup', title: t('settings_v2_backup_title'), description: t('settings_v2_backup_hint'), value: backedUp ? t('settings_v2_value_backed_up') : t('settings_v2_value_not_backed_up'), valueTone: backedUp ? 'default' : 'warning', text: [] },
      { kind: 'link', id: 'devices', to: '/dashboard/settings/devices', title: t('copy_devices_title'), description: t('copy_settings_row_hint'), text: ['phone mobile copy device transfer scan qr'] },
      { kind: 'link', id: 'wallet-data', to: '/recovery/wallet-data', title: t('settings_v2_wallet_data_title'), description: t('settings_v2_wallet_data_hint'), text: [] },
    ] },
    { id: 'wallet-identity', title: t('settings_v2_section_identity'), rows: [
      { kind: 'link', id: 'identity', to: '/dashboard/settings/identity', title: t('settings_v2_identity_title'), description: t('settings_v2_identity_hint'), text: [] },
      { kind: 'link', id: 'trust', to: '/dashboard/settings/trust', title: t('settings_v2_trust_title'), description: t('settings_v2_trust_hint'), text: [] },
    ] },
    // Auto-lock and notifications just for this profile (default: follow Settings).
    ...(identityKey ? [{ id: 'wallet-profile-prefs', title: t('profiles_prefs_section'), rows: [
      { kind: 'control' as const, id: 'profile-auto-lock', title: t('settings_auto_lock_title'), description: t('profiles_prefs_autolock_hint'), text: ['auto-lock lock idle timeout profile'],
        render: ({ titleId, hintId }: { titleId: string; hintId: string }) => <ProfileAutoLockControl identityKey={identityKey} titleId={titleId} hintId={hintId} /> },
      { kind: 'control' as const, id: 'profile-notifications', title: t('notify_setting_label'), description: t('profiles_prefs_notifications_hint'), text: ['notifications alerts profile'],
        render: ({ titleId, hintId }: { titleId: string; hintId: string }) => <ProfileNotificationsControl identityKey={identityKey} titleId={titleId} hintId={hintId} /> },
    ] }] : []),
    { id: 'wallet-payments', title: t('a11y_page_payments'), rows: [
      { kind: 'link', id: 'message-box', to: advanced('message-box'), title: t('msgbox_title'), description: t('wallet_settings_message_box_hint'), text: [] },
    ] },
    { id: 'wallet-advanced', title: t('settings_v2_section_advanced'), rows: [
      { kind: 'link', id: 'backup-storage', to: advanced('backup-storage-heading'), title: t('backup_storage_section_title'), description: t('wallet_settings_backup_storage_hint'), value: storageLabel, text: [] },
      { kind: 'link', id: 'permissions', to: advanced('permissions-settings-heading'), title: t('wallet_settings_permissions_title'), description: t('wallet_settings_permissions_hint'), text: [] },
      { kind: 'link', id: 'diagnosis', to: advanced('wallet-diagnosis-heading'), title: t('wallet_diagnosis_title'), description: t('wallet_settings_diagnosis_hint'), text: [] },
    ] },
    { id: 'wallet-remove', rows: [
      ...(tryOut ? [{ kind: 'link' as const, id: 'start-over', onClick: () => setLeaveOpen(true), title: t('tryout_start_over_title'), description: t('tryout_start_over_hint'), text: ['start over try out new wallet restore import welcome'] }] : []),
      { kind: 'link', id: 'remove', tone: 'danger', onClick: () => setRemoveOpen(true), title: t('settings_v2_remove_title'), description: t('settings_v2_remove_hint'), text: [] },
    ] },
  ]

  return <Box sx={{ maxWidth: 880 }}>
    <Typography variant="h1" sx={{ mb: 3 }}>{t('wallet_settings_title')}</Typography>

    {/* Which wallet these settings belong to. */}
    <Paper component="section" elevation={0} aria-label={profileName} sx={{ borderRadius: 4, mb: 4, overflow: 'hidden', bgcolor: 'background.paper' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} gap={2} sx={{ p: 3 }}>
        <Stack direction="row" alignItems="center" gap={2} sx={{ flex: 1, minWidth: 0 }}>
          <WalletAvatar name={profileName} identityKey={identityKey} size={52} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {renaming !== null
              ? <Box component="form" onSubmit={event => { event.preventDefault(); void saveName() }} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, maxWidth: 420 }}>
                  <TextField size="small" autoFocus fullWidth value={renaming} onChange={event => setRenaming(event.target.value)} disabled={savingName} inputProps={{ maxLength: managers.walletManager instanceof MnemonicProfileWalletManager ? MAX_PROFILE_NAME_LENGTH : 60, 'aria-label': t('wallet_rename_label') }}
                    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null) } }} />
                  <IconButton type="submit" aria-label={t('wallet_rename_save')} disabled={!renaming.trim() || savingName}><CheckmarkIcon /></IconButton>
                  <IconButton aria-label={t('wallet_rename_cancel')} onClick={() => setRenaming(null)} disabled={savingName}><CloseIcon /></IconButton>
                </Box>
              : <Stack direction="row" alignItems="center" gap={0.5} sx={{ minWidth: 0 }}>
                  <Typography variant="h4" component="p" noWrap title={profileName}>{profileName}</Typography>
                  <TryOutChip size="medium" />
                  {activeProfile && <Tooltip title={t('wallet_rename_label')}><IconButton id="wallet-rename" size="small" aria-label={t('wallet_rename_label')} onClick={() => setRenaming(activeProfile.name)} sx={{ color: 'text.secondary' }}><PencilOutlineIcon fontSize="small" /></IconButton></Tooltip>}
                </Stack>}
            <Typography variant="body2" color="text.secondary">{networkName} · {storageLabel}</Typography>
            {identityKey && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.25 }}>
              <Typography variant="caption" color="text.secondary" title={identityKey} sx={{ fontFamily: th => th.fonts.mono }}><Box component="span" sx={visuallyHidden}>{t('settings_v2_identity_key')}: </Box>{shortKey(identityKey)}</Typography>
              <CopyButton value={identityKey} label={t('cmd_identity_copy_key')} />
            </Stack>}
          </Box>
        </Stack>
        <Button id="wallet-switch-profile" onClick={openProfiles} aria-haspopup="dialog" sx={{ ...TONAL_BUTTON_SX, alignSelf: { xs: 'flex-start', sm: 'center' } }}>{t('wallet_settings_switch_profile')}</Button>
      </Stack>
      {/* Its colour, so it's easy to tell profiles apart (kept on this computer). */}
      {identityKey && <Box id="wallet-color" data-settings-anchor="wallet-color"><ProfileColorPicker identityKey={identityKey} /></Box>}
    </Paper>

    <Box id="wallet-settings-rows">{sections.map(section => <SettingsSection key={section.id} section={section} />)}</Box>
    <RemoveWalletDialog open={removeOpen} onClose={() => setRemoveOpen(false)} />
    <LeaveTryOutDialog open={leaveOpen} onClose={() => setLeaveOpen(false)} onKeep={() => history.push('/dashboard/settings/backup')} />
  </Box>
}
