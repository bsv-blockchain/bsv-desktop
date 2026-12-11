import { Link as RouterLink } from 'react-router-dom'
import { useState, useContext, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Typography,
  LinearProgress,
  Box,
  Paper,
  Button,
  TextField,
  Alert,
  Switch,
  FormControlLabel,
  FormHelperText,
  Collapse,
  Divider,
  Stack
} from '@mui/material'
import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext.js'

import { UserContext } from '../../../UserContext.js'
import { SkeletonBlock, SkeletonCard, SkeletonRegion } from '../../../components/Skeleton'
import { useWalletRefresh } from '../useWalletRefresh'
import BottomSheet from '../../../components/BottomSheet'
import MessageBoxConfig from '../../../components/MessageBoxConfig/index.tsx'
import DirectPayConfig from '../../../components/DirectPayConfig/index.tsx'
import WalletDiagnosis from './WalletDiagnosis.tsx'
import FeeSettings from './FeeSettings.tsx'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { EmptyState } from '../../../components/art/EmptyState'
import { StorageArt } from '../../../components/art/StorageArt'
import { AddIcon, ArrowBackIcon, CashOutlineIcon, SyncOutlineIcon, ChevronDownIcon, CloudOutlineIcon, LaptopOutlineIcon } from '../../../components/icons'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { useSubmitShortcut } from '../../../components/shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../SubmitHint'
import DeveloperSettings from './DeveloperSettings'
import { useFocusTarget } from './useFocusTarget'
/** Errors that mean the storage server couldn't be reached at all, rather than a reason it gave. */
const UNREACHABLE_ERROR = /network ?error|failed to fetch|fetch failed|load failed|ERR_NAME_NOT_RESOLVED|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i

/**
 * The advanced settings, in two parts. `device`: what holds for every wallet on this device
 * (transaction fees, direct payments), under Settings. `wallet`: the open wallet's own (message
 * box, backup storage, app permission defaults, troubleshooting), under Wallet settings.
 * A link may name a section in its hash (#fee-settings-heading, #message-box…): the page opens there.
 */
export type AdvancedSettingsPart = 'device' | 'wallet'

/** Scrolls to a section and puts focus on it, so keyboard and screen reader users land there too. */
function focusSection(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  target.scrollIntoView({ block: 'start', behavior: 'smooth' })
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: true })
}

const AdvancedSettings = ({ part = 'device' }: { part?: AdvancedSettingsPart }) => {
  const { t } = useTranslation()
  const wallet = part === 'wallet'
  const { chain, useRemoteStorage, storageUrl, backupStorageUrls, addBackupStorageUrl, removeBackupStorageUrl, syncBackupStorage, setPrimaryStorage, permissionsConfig, updatePermissionsConfig } = useContext(WalletContext)
  const { pageLoaded } = useContext(UserContext)
  // The refresh shortcut loads the fee policy and the message box status again.
  const [reloadKey, setReloadKey] = useState(0)
  useWalletRefresh(() => setReloadKey(key => key + 1))

  // Backup storage state
  const [showBackupDialog, setShowBackupDialog] = useState(false)
  const [newBackupUrl, setNewBackupUrl] = useState('')
  const [backupLoading, setBackupLoading] = useState(false)
  /** Why the last add failed, shown in the sheet (the toast only says that it failed). */
  const [addBackupError, setAddBackupError] = useState('')
  const [syncLoading, setSyncLoading] = useState(false)

  // Sync progress state
  const [showSyncProgress, setShowSyncProgress] = useState(false)
  const [syncProgressLogs, setSyncProgressLogs] = useState<string[]>([])
  const [syncComplete, setSyncComplete] = useState(false)
  const [syncError, setSyncError] = useState('')

  // Permissions configuration state
  const [localPermissionsConfig, setLocalPermissionsConfig] = useState(permissionsConfig)
  const [permissionsExpanded, setPermissionsExpanded] = useState(false)

  useEffect(() => {
    setLocalPermissionsConfig(permissionsConfig)
  }, [permissionsConfig])

  const handleAddBackupStorage = async (local?: boolean) => {
    if (!newBackupUrl && !local) {
      toast.error(t('backup_error_empty_url'));
      return;
    }

    let release: (() => void) | undefined
    setAddBackupError('')
    try {
      release = beginUserWalletOperation()
      setBackupLoading(true);
      await addBackupStorageUrl(local ? 'LOCAL_STORAGE' : newBackupUrl);
      setShowBackupDialog(false);
      setNewBackupUrl('');
    } catch (e: any) {
      console.error('[AdvancedSettings] Add backup failed:', e);
      // A transport failure carries the raw request ("Network error while sending authenticated
      // request to …: Failed to fetch"): say it plainly; the detail is in the console above.
      const message = e?.message || String(e)
      setAddBackupError(UNREACHABLE_ERROR.test(message) ? t('backup_error_unreachable') : message);
      toast.error(t('backup_error_add_failed'));
    } finally {
      release?.()
      setBackupLoading(false);
    }
  }

  const handleRemoveBackupStorage = async (url: string) => {
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      setBackupLoading(true);
      await removeBackupStorageUrl(url);
    } catch (e) {
      // Error already shown by removeBackupStorageUrl
    } finally {
      release?.()
      setBackupLoading(false);
    }
  }

  const handleMakePrimary = async (target: string) => {
    setSyncError('');
    setSyncProgressLogs([]);
    setSyncComplete(false);
    setShowSyncProgress(true);
    setBackupLoading(true);
    const progressCallback = (message: string) => {
      for (const line of message.split('\n')) {
        if (line.trim()) setSyncProgressLogs((prev) => [...prev, line]);
      }
    };
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await setPrimaryStorage(target, progressCallback);
    } catch (e: any) {
      console.error('[Settings] setPrimaryStorage failed:', e);
      setSyncError(e?.message || 'Couldn\'t switch primary storage. Try again.');
    } finally {
      // Mark complete regardless of outcome so the dialog button flips from Cancel to Close.
      release?.()
      setSyncComplete(true);
      setBackupLoading(false);
    }
  }

  const handleSyncBackupStorage = async () => {
    // Reset state
    setSyncError('');
    setSyncProgressLogs([]);
    setSyncComplete(false);
    setShowSyncProgress(true);
    setSyncLoading(true);

    // Progress callback to capture log messages
    const progressCallback = (message: string) => {
      const lines = message.split('\n');
      for (const line of lines) {
        if (line.trim()) {
          setSyncProgressLogs((prev) => [...prev, line]);
        }
      }
    };

    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await syncBackupStorage(progressCallback);
      toast.success(t('sync_backup_success'));
    } catch (e: any) {
      console.error('Sync error:', e);
      setSyncError(e?.message || String(e));
      console.error('[AdvancedSettings] Sync failed:', e);
      toast.error(t('sync_backup_error'));
    } finally {
      release?.()
      setSyncComplete(true);
      setSyncLoading(false);
    }
  }

  const handlePermissionToggle = (key: keyof typeof localPermissionsConfig) => {
    setLocalPermissionsConfig(prev => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  const handleSavePermissions = async () => {
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await updatePermissionsConfig(localPermissionsConfig)
      handleReloadApp()
    } catch (e) {
      // Error already shown by updatePermissionsConfig
    } finally { release?.() }
  }

  const handleResetPermissions = () => {
    setLocalPermissionsConfig(permissionsConfig)
    setPermissionsExpanded(false)
  }

  // Cmd/Ctrl+Enter adds the backup storage typed in the sheet.
  useSubmitShortcut(() => { void handleAddBackupStorage(false) }, showBackupDialog && !backupLoading && !!newBackupUrl)
  // Opened at a section (#message-box, from a Settings or Wallet settings row) or at one control
  // (?focus=perm-…, from Settings search): go there once the page is drawn. App permissions open
  // first when one of their switches is asked for.
  useFocusTarget({ ready: pageLoaded, reveal: anchor => { if (anchor.startsWith('perm-')) setPermissionsExpanded(true) } })
  usePageCommands('advanced-settings', wallet ? [
    { id: 'advanced.add-backup', title: t('cmd_advanced_add_backup'), section: 'page', icon: AddIcon, keywords: ['storage', 'backup'], perform: () => setShowBackupDialog(true) },
    ...(backupStorageUrls.length > 0 ? [{ id: 'advanced.sync-backups', title: t('cmd_advanced_sync_backups'), section: 'page', icon: SyncOutlineIcon, keywords: ['storage', 'backup'], perform: () => { if (!syncLoading && !backupLoading) void handleSyncBackupStorage() } } satisfies Command] : []),
  ] : [
    { id: 'advanced.fees', title: t('cmd_advanced_fees'), section: 'page', icon: CashOutlineIcon, keywords: ['fee rate', 'network fee'], perform: () => focusSection('fee-settings-heading') },
  ], [t, wallet, backupStorageUrls.length, syncLoading, backupLoading])

  const handleReloadApp = () => {
    window.location.reload()
  }

  if (!pageLoaded) {
    // The page's sections in waiting, in their places, so nothing jumps when they arrive.
    return (
      <SkeletonRegion label={t('settings_advanced_loading')} sx={{ maxWidth: 880, pb: 4 }}>
        <SkeletonBlock width={150} height={14} sx={{ mb: 3 }} />
        <SkeletonBlock width={260} height={32} sx={{ mb: 1.5 }} />
        <SkeletonBlock width="55%" height={14} sx={{ mb: 4 }} />
        {[0, 1, 2].map(i => <SkeletonCard key={i} sx={{ mb: 4 }} />)}
      </SkeletonRegion>
    )
  }

  return (
    <Box sx={{ maxWidth: 880, pb: 4 }}>
      <Button component={RouterLink} to={wallet ? '/dashboard/wallet-settings' : '/dashboard/settings'} size="small" startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={{ color: 'text.secondary', marginInlineStart: -1, mb: 2, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } }}>{wallet ? t('wallet_settings_back') : t('settings_back')}</Button>
      <Typography variant="h1" color="textPrimary" sx={{ mb: 1 }}>
        {wallet ? t('wallet_settings_advanced_title') : t('settings_payments_title')}
      </Typography>
      <Typography variant="body1" color="textSecondary" sx={{ mb: 4, maxWidth: '68ch' }}>
        {wallet ? t('wallet_settings_advanced_intro') : t('settings_payments_intro')}
      </Typography>

      {!wallet && <>
        <FeeSettings key={`${chain}-${useRemoteStorage}`} chain={chain} remote={useRemoteStorage} reloadKey={reloadKey} />

        <Box id="direct-payments" sx={{ my: 3, outline: 'none' }}>
          <DirectPayConfig />
        </Box>
      </>}

      {wallet && <>
      <Box id="message-box" sx={{ mb: 4, outline: 'none' }}>
        <MessageBoxConfig reloadKey={reloadKey} />
      </Box>

      <Paper component="section" aria-labelledby="backup-storage-heading" elevation={0} sx={{ p: 3, mb: 4, bgcolor: 'background.paper', borderRadius: 4 }}>
        <Typography id="backup-storage-heading" variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('backup_storage_section_title')}
        </Typography>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 3, maxWidth: '68ch' }}>
          {t('backup_storage_section_description')}
        </Typography>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {/* Active Storage (not removable) */}
          {/* Where the wallet lives now: this computer, or a storage server. */}
          <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
            <Box aria-hidden="true" sx={{ width: 36, height: 36, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary, flexShrink: 0 }}>
              {useRemoteStorage ? <CloudOutlineIcon sx={{ fontSize: 19 }} /> : <LaptopOutlineIcon sx={{ fontSize: 19 }} />}
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="subtitle2">{useRemoteStorage ? (() => { try { return new URL(storageUrl).host } catch { return storageUrl } })() : t('backup_storage_this_computer')}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap title={useRemoteStorage ? storageUrl : undefined} sx={{ display: 'block', fontFamily: theme => useRemoteStorage ? theme.fonts.mono : 'inherit' }}>{useRemoteStorage ? storageUrl : t('backup_storage_this_computer_hint')}</Typography>
            </Box>
            <Box component="span" sx={{ typography: 'caption', fontWeight: 600, px: 1, py: 0.25, borderRadius: 999, bgcolor: theme => theme.tokens.fillSecondary, flexShrink: 0 }}>{t('backup_storage_primary')}</Box>
          </Stack>

          {backupStorageUrls.length === 0 && (
            <EmptyState compact art={<StorageArt scale={0.75} />} title={t('empty_backup_storage_title')} body={t('empty_backup_storage_body')} headingComponent="h3" />
          )}

          {/* Backup Storage List */}
          {backupStorageUrls.length > 0 && (
            <Box>
              <Typography variant="subtitle2" color="textSecondary" sx={{ mb: 1 }}>
                {t('backup_storage_providers_label', { count: backupStorageUrls.length })}
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {backupStorageUrls.map((url, index) => (
                  <Box
                    key={url}
                    sx={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 2,
                      bgcolor: theme => theme.tokens.fillTertiary,
                      px: 2, py: 1.5,
                      borderRadius: 3
                    }}
                  >
                    <Box component="div" sx={{
                      typography: 'body2',
                      fontFamily: theme => url === 'LOCAL_STORAGE' ? 'inherit' : theme.fonts.mono,
                      wordBreak: 'break-all',
                      flex: 1,
                      minWidth: 160
                    }}>
                      {url === 'LOCAL_STORAGE' ? t('backup_storage_local_electron') : url}
                    </Box>
                    <Button
                      variant="contained"
                      color="primary"
                      size="small"
                      onClick={() => handleMakePrimary(url)}
                      disabled={backupLoading}
                      aria-label={t('a11y_settings_make_primary_named', { action: t('backup_storage_make_primary_button'), name: url === 'LOCAL_STORAGE' ? t('backup_storage_local_electron') : url })}
                    >
                      {t('backup_storage_make_primary_button')}
                    </Button>
                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      onClick={() => handleRemoveBackupStorage(url)}
                      disabled={backupLoading}
                      aria-label={t('a11y_settings_remove_backup_named', { action: t('backup_storage_remove_button'), name: url === 'LOCAL_STORAGE' ? t('backup_storage_local_electron') : url })}
                    >
                      {t('backup_storage_remove_button')}
                    </Button>
                  </Box>
                ))}
              </Box>
            </Box>
          )}

          {/* Action Buttons */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mt: 1 }}>
            <Button
              id="backup-storage-add"
              variant="contained"
              onClick={() => setShowBackupDialog(true)}
              disabled={backupLoading}
            >
              {t('backup_storage_add_button')}
            </Button>
            {backupStorageUrls.length > 0 && (
              <Button
                id="backup-storage-sync"
                variant="outlined"
                onClick={handleSyncBackupStorage}
                disabled={syncLoading || backupLoading}
              >
                {syncLoading ? t('backup_storage_sync_syncing') : t('backup_storage_sync_button')}
              </Button>
            )}
          </Box>

        </Box>
      </Paper>

      <BottomSheet
        open={showBackupDialog}
        onClose={() => { setShowBackupDialog(false); setAddBackupError('') }}
        busy={backupLoading}
        title={t('backup_dialog_title')}
        actions={<>
          <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => { setShowBackupDialog(false); setAddBackupError('') }} disabled={backupLoading}>
            {t('backup_dialog_cancel_button')}
          </Button>
          <Button
            size="large"
            sx={{ flex: 1 }}
            onClick={() => handleAddBackupStorage(false)}
            variant="contained"
            disabled={backupLoading || !newBackupUrl}
            aria-keyshortcuts={submitKeyShortcuts()}
          >
            {backupLoading ? t('backup_dialog_add_loading') : t('backup_dialog_add_button')}
            {!backupLoading && <SubmitHint />}
          </Button>
        </>}
      >
          {/* Only show local storage option if remote storage is primary AND local storage not already in backups */}
          {useRemoteStorage && !backupStorageUrls.includes('LOCAL_STORAGE') && (
            <>
              <Box sx={{ mt: 1 }}>
                <Button
                  variant="contained"
                  fullWidth
                  onClick={() => {
                    handleAddBackupStorage(true)
                  }}
                  disabled={backupLoading}
                >
                  {t('backup_dialog_local_storage_button')}
                </Button>
              </Box>

              <Divider sx={{ my: 2 }}>{t('backup_dialog_divider_text')}</Divider>
            </>
          )}

          <TextField
            fullWidth
            label={t('backup_dialog_url_label')}
            placeholder={t('backup_dialog_url_placeholder')}
            value={newBackupUrl === 'LOCAL_STORAGE' ? '' : newBackupUrl}
            onChange={(e) => { setNewBackupUrl(e.target.value); setAddBackupError('') }}
            disabled={backupLoading}
            type="url"
            autoComplete="url"
            sx={{ mt: 2 }}
          />
          {addBackupError && <Alert severity="error" sx={{ mt: 2 }}>{addBackupError}</Alert>}
      </BottomSheet>

      <BottomSheet
        open={showSyncProgress}
        onClose={() => setShowSyncProgress(false)}
        busy={syncLoading || backupLoading}
        width="md"
        title={t('sync_progress_dialog_title')}
        actions={
          <Button
            onClick={() => setShowSyncProgress(false)}
            disabled={syncLoading || backupLoading}
            variant="contained"
          >
            {syncComplete ? t('sync_progress_close_button') : t('sync_progress_cancel_button')}
          </Button>
        }
      >
          {syncError && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {syncError}
            </Alert>
          )}
          <Box
            role="log"
            aria-live="polite"
            aria-label={t('sync_progress_dialog_title')}
            tabIndex={0}
            sx={{
              width: '100%',
              boxSizing: 'border-box',
              maxHeight: 400,
              overflowY: 'auto',
              whiteSpace: 'pre-wrap',
              typography: 'caption',
              fontFamily: theme => theme.fonts.mono,
              bgcolor: 'action.hover',
              p: 2,
              borderRadius: 1
            }}
          >
            {syncProgressLogs.length === 0 && !syncComplete && (
              <Typography variant="body2" color="textSecondary">
                {t('sync_progress_initializing')}
              </Typography>
            )}
            {syncProgressLogs.map((log, index) => (
              <Box key={index} sx={{ mb: 0.5 }}>
                {log}
              </Box>
            ))}
            {syncComplete && syncProgressLogs.length === 0 && !syncError && (
              <Typography variant="body2" color="success.main" role="status">
                {t('sync_progress_complete')}
              </Typography>
            )}
          </Box>
          {(syncLoading || backupLoading) && (
            <Box sx={{ mt: 2 }}>
              <LinearProgress aria-label={t('sync_progress_dialog_title')} />
            </Box>
          )}
      </BottomSheet>

      <Paper component="section" aria-labelledby="permissions-settings-heading" elevation={0} sx={{ p: 3, mb: 4, bgcolor: 'background.paper', borderRadius: 4 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
          <Typography id="permissions-settings-heading" variant="h4" component="h2">
            {t('permissions_section_title')}
          </Typography>
<Button
            size="small"
            endIcon={<ChevronDownIcon sx={{ transition: 'transform 200ms', transform: permissionsExpanded ? 'rotate(180deg)' : 'none' }} />}
            sx={{ borderRadius: 999, px: 1.75, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}
            aria-expanded={permissionsExpanded}
            aria-controls="permissions-settings-panel"
            onClick={() => setPermissionsExpanded(!permissionsExpanded)}
          >
            {permissionsExpanded ? t('permissions_advanced_hide') : t('permissions_advanced_show')}
          </Button>
        </Box>

        {/* What the section is for, as plain text under the heading (not a note box). */}
        <Typography variant="body2" color="text.secondary" sx={{ mt: -1, maxWidth: '68ch', textWrap: 'pretty' }}>{t('permissions_info_alert')}</Typography>

        <Collapse in={permissionsExpanded} id="permissions-settings-panel">
          <Box sx={{ mt: 2 }}>
            <Typography id="permissions-protocol-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_protocol_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-protocol-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekProtocolPermissionsForSigning"
                    checked={localPermissionsConfig.seekProtocolPermissionsForSigning}
                    onChange={() => handlePermissionToggle('seekProtocolPermissionsForSigning')}
                  />
                }
                label={t('permissions_protocol_signing')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekProtocolPermissionsForEncrypting"
                    checked={localPermissionsConfig.seekProtocolPermissionsForEncrypting}
                    onChange={() => handlePermissionToggle('seekProtocolPermissionsForEncrypting')}
                  />
                }
                label={t('permissions_protocol_encryption')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekProtocolPermissionsForHMAC"
                    checked={localPermissionsConfig.seekProtocolPermissionsForHMAC}
                    onChange={() => handlePermissionToggle('seekProtocolPermissionsForHMAC')}
                  />
                }
                label={t('permissions_protocol_hmac')}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            <Typography id="permissions-identity-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_identity_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-identity-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionsForPublicKeyRevelation"
                    checked={localPermissionsConfig.seekPermissionsForPublicKeyRevelation}
                    onChange={() => handlePermissionToggle('seekPermissionsForPublicKeyRevelation')}
                  />
                }
                label={t('permissions_identity_public_key')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionsForIdentityKeyRevelation"
                    checked={localPermissionsConfig.seekPermissionsForIdentityKeyRevelation}
                    onChange={() => handlePermissionToggle('seekPermissionsForIdentityKeyRevelation')}
                  />
                }
                label={t('permissions_identity_key')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionsForCounterpartyKeyLinkageRevelation"
                    checked={localPermissionsConfig.seekPermissionsForCounterpartyKeyLinkageRevelation}
                    onChange={() => handlePermissionToggle('seekPermissionsForCounterpartyKeyLinkageRevelation')}
                  />
                }
                label={t('permissions_identity_linkage_counterparty')}
              />
              <Box>
                <FormControlLabel
                  control={
                    <Switch
                      id="perm-seekPermissionsForSpecificKeyLinkageRevelation"
                      checked={localPermissionsConfig.seekPermissionsForSpecificKeyLinkageRevelation}
                      onChange={() => handlePermissionToggle('seekPermissionsForSpecificKeyLinkageRevelation')}
                      inputProps={{ 'aria-describedby': 'permissions-specific-linkage-helper' }}
                    />
                  }
                  label={t('permissions_identity_linkage_specific')}
                />
                <FormHelperText id="permissions-specific-linkage-helper" sx={{ ml: 6, mt: -0.5 }}>
                  {t('permissions_identity_linkage_specific_helper')}
                </FormHelperText>
              </Box>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionsForIdentityResolution"
                    checked={localPermissionsConfig.seekPermissionsForIdentityResolution}
                    onChange={() => handlePermissionToggle('seekPermissionsForIdentityResolution')}
                  />
                }
                label={t('permissions_identity_resolution')}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            <Typography id="permissions-basket-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_basket_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-basket-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekBasketInsertionPermissions"
                    checked={localPermissionsConfig.seekBasketInsertionPermissions}
                    onChange={() => handlePermissionToggle('seekBasketInsertionPermissions')}
                  />
                }
                label={t('permissions_basket_insertion')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekBasketListingPermissions"
                    checked={localPermissionsConfig.seekBasketListingPermissions}
                    onChange={() => handlePermissionToggle('seekBasketListingPermissions')}
                  />
                }
                label={t('permissions_basket_listing')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekBasketRemovalPermissions"
                    checked={localPermissionsConfig.seekBasketRemovalPermissions}
                    onChange={() => handlePermissionToggle('seekBasketRemovalPermissions')}
                  />
                }
                label={t('permissions_basket_removal')}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            <Typography id="permissions-certificate-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_certificate_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-certificate-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekCertificateAcquisitionPermissions"
                    checked={localPermissionsConfig.seekCertificateAcquisitionPermissions}
                    onChange={() => handlePermissionToggle('seekCertificateAcquisitionPermissions')}
                  />
                }
                label={t('permissions_certificate_acquisition')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekCertificateDisclosurePermissions"
                    checked={localPermissionsConfig.seekCertificateDisclosurePermissions}
                    onChange={() => handlePermissionToggle('seekCertificateDisclosurePermissions')}
                  />
                }
                label={t('permissions_certificate_disclosure')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekCertificateRelinquishmentPermissions"
                    checked={localPermissionsConfig.seekCertificateRelinquishmentPermissions}
                    onChange={() => handlePermissionToggle('seekCertificateRelinquishmentPermissions')}
                  />
                }
                label={t('permissions_certificate_relinquishment')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekCertificateListingPermissions"
                    checked={localPermissionsConfig.seekCertificateListingPermissions}
                    onChange={() => handlePermissionToggle('seekCertificateListingPermissions')}
                  />
                }
                label={t('permissions_certificate_listing')}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            <Typography id="permissions-action-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_action_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-action-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionWhenApplyingActionLabels"
                    checked={localPermissionsConfig.seekPermissionWhenApplyingActionLabels}
                    onChange={() => handlePermissionToggle('seekPermissionWhenApplyingActionLabels')}
                  />
                }
                label={t('permissions_action_label_apply')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekPermissionWhenListingActionsByLabel"
                    checked={localPermissionsConfig.seekPermissionWhenListingActionsByLabel}
                    onChange={() => handlePermissionToggle('seekPermissionWhenListingActionsByLabel')}
                  />
                }
                label={t('permissions_action_label_listing')}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            <Typography id="permissions-general-heading" variant="h6" component="h3" sx={{ mb: 1.5 }}>{t('permissions_general_heading')}</Typography>
            <Box role="group" aria-labelledby="permissions-general-heading" sx={{ display: 'flex', flexDirection: 'column', gap: 1, ml: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekGroupedPermission"
                    checked={localPermissionsConfig.seekGroupedPermission}
                    onChange={() => handlePermissionToggle('seekGroupedPermission')}
                  />
                }
                label={t('permissions_general_grouped')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-seekSpendingPermissions"
                    checked={localPermissionsConfig.seekSpendingPermissions}
                    onChange={() => handlePermissionToggle('seekSpendingPermissions')}
                  />
                }
                label={t('permissions_general_spending')}
              />
              <FormControlLabel
                control={
                  <Switch
                    id="perm-differentiatePrivilegedOperations"
                    checked={localPermissionsConfig.differentiatePrivilegedOperations}
                    onChange={() => handlePermissionToggle('differentiatePrivilegedOperations')}
                  />
                }
                label={t('permissions_general_privileged')}
              />
            </Box>

            <Box sx={{ mt: 3, display: 'flex', gap: 1.5, justifyContent: 'flex-end' }}>
              <Button
                variant="outlined"
                onClick={handleResetPermissions}
              >
                {t('permissions_reset_button')}
              </Button>
              <Button
                variant="contained"
                onClick={handleSavePermissions}
              >
                {t('permissions_save_button')}
              </Button>
            </Box>
          </Box>
        </Collapse>
      </Paper>

      <WalletDiagnosis />

      {/* Switches for testing, kept on this computer. */}
      <DeveloperSettings />
      </>}
    </Box>
  )
}

export default AdvancedSettings
