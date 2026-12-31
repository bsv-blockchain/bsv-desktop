import { useState, useContext, useRef, useEffect } from 'react'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from '../identifier/IdentifierTerm'
import {
  Typography,
  Box,
  Paper,
  Button,
  Chip,
  TextField,
  Stack,
  Alert,
  CircularProgress,
  Collapse,
  List,
  ListItem,
  ListItemText,
  ListItemSecondaryAction,
  IconButton,
  Tooltip
} from '@mui/material'

import { WalletContext } from '../../WalletContext'
import { beginUserWalletOperation } from '../../services/httpBridgeSession'
import { isTtnMessageBox } from '../../networkConfig'
import { MESSAGEBOX_HOST } from '../../config'
import BottomSheet from '../BottomSheet'
import { useSubmitShortcut } from '../shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../../pages/Dashboard/SubmitHint'
import { ChevronDownIcon, ChevronUpIcon, TrashOutlineIcon } from '../icons'
import { SkeletonBlock, SkeletonRegion } from '../Skeleton'

interface MessageBoxConfigProps {
  showTitle?: boolean
  embedded?: boolean
  /** bumped by the page to check the anointment status again (the refresh shortcut) */
  reloadKey?: number
}

/** How long to wait for the message box client before showing the status as it stands. */
const STATUS_WAIT_MS = 10_000

export default function MessageBoxConfig({ showTitle = true, embedded = false, reloadKey = 0 }: MessageBoxConfigProps) {
  const { t } = useTranslation()
  const {
    chain,
    useMessageBox,
    messageBoxUrl,
    updateMessageBoxUrl,
    removeMessageBoxUrl,
    isHostAnointed,
    registrationPending,
    anointedHosts,
    anointmentLoading,
    anointCurrentHost,
    revokeHostAnointment,
    checkAnointmentStatus,
    peerPayClient,
    switchingNetwork
  } = useContext(WalletContext)

  const [showMessageBoxDialog, setShowMessageBoxDialog] = useState(false)
  const [newMessageBoxUrl, setNewMessageBoxUrl] = useState('')
  const [messageBoxLoading, setMessageBoxLoading] = useState(false)
  const [showAnointedHosts, setShowAnointedHosts] = useState(false)
  const [operationError, setOperationError] = useState('')
  const mutationLock = useRef(false)
  const mutationBusy = messageBoxLoading || anointmentLoading || switchingNetwork
  const configured = useMessageBox && !!messageBoxUrl
  /** Until the status has been read once, it shows in waiting instead of a guess ("Not anointed"). */
  const [statusKnown, setStatusKnown] = useState(!configured)
  useEffect(() => {
    if (!configured) { setStatusKnown(true); return }
    let alive = true
    // No client yet: it checks the status when it connects. Don't wait on it for ever.
    if (!peerPayClient) {
      const timer = setTimeout(() => { if (alive) setStatusKnown(true) }, STATUS_WAIT_MS)
      return () => { alive = false; clearTimeout(timer) }
    }
    // Read only: queries the host's advertisements, keeping what is shown until it answers.
    void checkAnointmentStatus().catch(() => {}).finally(() => { if (alive) setStatusKnown(true) })
    return () => { alive = false }
  }, [configured, messageBoxUrl, peerPayClient, reloadKey])

  const mutate = async (operation: () => Promise<void>) => {
    if (mutationLock.current || switchingNetwork) return
    mutationLock.current = true
    setMessageBoxLoading(true)
    setOperationError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      await operation()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error))
    } finally {
      release?.()
      mutationLock.current = false
      setMessageBoxLoading(false)
    }
  }

  const ttnHostMissing = chain === 'ttn' && !isTtnMessageBox(newMessageBoxUrl)
  const handleSetupMessageBox = async () => {
    if (ttnHostMissing) return
    await mutate(async () => {
      await updateMessageBoxUrl(newMessageBoxUrl.trim())
      setShowMessageBoxDialog(false)
      setNewMessageBoxUrl('')
    })
  }

  // Cmd/Ctrl+Enter saves the message box typed in the sheet.
  useSubmitShortcut(() => { void handleSetupMessageBox() }, showMessageBoxDialog && !mutationBusy)

  const handleRemoveMessageBox = () => mutate(() => removeMessageBoxUrl())
  const handleAnointHost = () => mutate(() => anointCurrentHost())
  const handleRevokeHost = (token: (typeof anointedHosts)[number]) => mutate(() => revokeHostAnointment(token))

  const content = (
    <>
      {showTitle && (
        <>
          <Typography variant="h4" sx={{ mb: 1 }}>
            {t('msgbox_title')}
          </Typography>
          <Typography variant="body2" color="textSecondary" sx={{ mb: 3, maxWidth: '68ch' }}>
            {t('msgbox_description')}
          </Typography>
        </>
      )}

      {operationError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setOperationError('')}>{operationError}</Alert>}

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* Display current URL if configured */}
        {useMessageBox && messageBoxUrl ? (
          <>
            <Box>
              <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 1 }}>
                {t('msgbox_current_url_label')}
              </Typography>
              <Box component="div" sx={{
                wordBreak: 'break-all',
                bgcolor: 'action.hover',
                px: 1.5,
                py: 1,
                borderRadius: 1,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 1
              }}>
                <Typography component="span" variant="body2" sx={{ fontFamily: theme => theme.fonts.mono }}>{messageBoxUrl}</Typography>
                {statusKnown ? (
                  <Chip
                    label={isHostAnointed ? t('msgbox_anointed') : registrationPending ? t('activity_v2_filter_pending') : t('msgbox_not_anointed')}
                    color={isHostAnointed ? "success" : "warning"}
                    size="small"
                  />
                ) : <SkeletonBlock width={88} height={24} radius={12} />}
              </Box>
            </Box>

            {/* Anointment Status and Actions */}
            {!statusKnown && (
              <SkeletonRegion label={t('msgbox_status_loading')} sx={{ mt: 1, p: 2, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, display: 'flex', flexDirection: 'column', gap: 1 }}>
                <SkeletonBlock width="80%" height={12} />
                <SkeletonBlock width="55%" height={12} />
              </SkeletonRegion>
            )}
            {statusKnown && !isHostAnointed && (
              <Alert severity={registrationPending ? 'info' : 'warning'} sx={{
                mt: 1, flexWrap: 'wrap', alignItems: 'center',
                '& .MuiAlert-message': { flex: '1 1 12rem', overflowWrap: 'anywhere' },
                '& .MuiAlert-action': { p: 0, m: 0, ml: 'auto' }
              }}
                action={<Button variant="contained" size="small" onClick={registrationPending ? () => void mutate(checkAnointmentStatus) : handleAnointHost} disabled={mutationBusy} sx={{ borderRadius: 999, px: 2, minHeight: 44 }}
                  startIcon={anointmentLoading ? <CircularProgress size={16} color="inherit" aria-hidden /> : null}>
                  {registrationPending ? t('header_refresh') : anointmentLoading ? t('msgbox_anointing') : t('msgbox_anoint_button')}
                </Button>}>
                <Typography variant="body2" sx={{ textWrap: 'pretty' }}>{registrationPending ? t('msgbox_registration_pending') : t('msgbox_not_anointed_short')}</Typography>
              </Alert>
            )}

            {statusKnown && isHostAnointed && (
              <Alert severity="success" sx={{ mt: 1 }}>
                <Typography variant="body2">
                  <Trans i18nKey="msgbox_anointed_description" components={{ id: <IdentifierTerm /> }} />
                </Typography>
              </Alert>
            )}

            {/* Show all anointed hosts */}
            {anointedHosts.length > 0 && (
              <Box sx={{ mt: 1 }}>
                <Button
                  size="small"
                  aria-expanded={showAnointedHosts}
                  aria-controls="msgbox-anointed-hosts"
                  onClick={() => setShowAnointedHosts(!showAnointedHosts)}
                  endIcon={showAnointedHosts ? <ChevronUpIcon /> : <ChevronDownIcon />}
                >
                  {showAnointedHosts ? t('msgbox_hide_anointed_hosts') : t('msgbox_show_anointed_hosts')} ({anointedHosts.length})
                </Button>
                <Collapse in={showAnointedHosts} id="msgbox-anointed-hosts">
                  <List dense sx={{ bgcolor: 'action.hover', borderRadius: 1, mt: 1 }}>
                    {anointedHosts.map((token, index) => (
                      <ListItem key={`${token.txid}-${token.outputIndex}`}>
                        <ListItemText
                          primary={token.host}
                          secondary={`${t('msgbox_txid_label')}: ${token.txid.slice(0, 8)}...${token.txid.slice(-8)}`}
                          primaryTypographyProps={{ variant: 'body2', sx: { fontFamily: theme => theme.fonts.mono } }}
                          secondaryTypographyProps={{ title: token.txid, sx: { fontFamily: theme => theme.fonts.mono } }}
                        />
                        <ListItemSecondaryAction>
                          <Tooltip title={t('msgbox_revoke_tooltip')}>
                            {/* A span, so the tooltip still gets events while the button is disabled. */}
                            <span style={{ display: 'inline-flex' }}>
                            <IconButton
                              edge="end"
                              size="small"
                              aria-label={t('a11y_revoke_host', { host: token.host })}
                              onClick={() => void handleRevokeHost(token)}
                              disabled={mutationBusy}
                            >
                              {anointmentLoading ? <CircularProgress size={16} aria-label={t('a11y_loading')} /> : <TrashOutlineIcon fontSize="small" />}
                            </IconButton>
                            </span>
                          </Tooltip>
                        </ListItemSecondaryAction>
                      </ListItem>
                    ))}
                  </List>
                </Collapse>
              </Box>
            )}

            {/* Change the server (the usual job) on the left; removing it, quiet and red, at the far end. */}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mt: 2 }}>
              <Button
                sx={{ borderRadius: 999, px: 2, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}
                onClick={() => setShowMessageBoxDialog(true)}
                disabled={mutationBusy}
              >
                {t('msgbox_update_url_button')}
              </Button>
              <Button
                color="error"
                sx={{ ml: 'auto', borderRadius: 999, px: 2 }}
                onClick={handleRemoveMessageBox}
                disabled={mutationBusy}
              >
                {t('msgbox_remove_button')}
              </Button>
            </Box>
          </>
        ) : (
          <Button
            variant="contained"
            size="large"
            onClick={() => setShowMessageBoxDialog(true)}
            disabled={mutationBusy}
            fullWidth
          >
            {t('msgbox_enter_url_button')}
          </Button>
        )}
      </Box>

      <BottomSheet
        open={showMessageBoxDialog}
        onClose={() => setShowMessageBoxDialog(false)}
        busy={messageBoxLoading}
        title={useMessageBox && messageBoxUrl ? t('msgbox_dialog_update_title') : t('msgbox_dialog_enter_title')}
        actions={<>
          <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => setShowMessageBoxDialog(false)} disabled={messageBoxLoading}>
            {t('msgbox_cancel')}
          </Button>
          <Button
            size="large"
            sx={{ flex: 1 }}
            onClick={handleSetupMessageBox}
            variant="contained"
            disabled={mutationBusy || ttnHostMissing}
            aria-keyshortcuts={submitKeyShortcuts()}
          >
            {messageBoxLoading ? t('msgbox_saving') : t('msgbox_save')}
            {!messageBoxLoading && <SubmitHint />}
          </Button>
        </>}
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          {useMessageBox && messageBoxUrl && (
            <Alert severity="info">
              {t('msgbox_dialog_current')}: {messageBoxUrl}
            </Alert>
          )}
          <TextField
            fullWidth
            label={t('msgbox_url_field_label')}
            placeholder={chain === 'ttn' ? 'https://' : MESSAGEBOX_HOST}
            error={ttnHostMissing && !!newMessageBoxUrl}
            helperText={chain === 'ttn' ? t('msgbox_ttn_address') : `Leave empty to use ${MESSAGEBOX_HOST}`}
            value={newMessageBoxUrl}
            onChange={(e) => setNewMessageBoxUrl(e.target.value)}
            disabled={mutationBusy}
            autoFocus
          />
          <Alert severity="info">
            {t('msgbox_dialog_anoint_info')}
          </Alert>
        </Stack>
      </BottomSheet>
    </>
  )

  if (embedded) {
    return content
  }

  return (
    <Paper elevation={0} sx={{ p: 3, bgcolor: 'background.paper' }}>
      {content}
    </Paper>
  )
}
