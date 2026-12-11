import React, { useState, useEffect, useCallback, useContext, useMemo } from 'react'
import {
  List,
  ListItem,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Typography,
  Button,
  IconButton,
  Paper,
  ListSubheader,
  CircularProgress,
  Box
} from '@mui/material'
import makeStyles from '@mui/styles/makeStyles'
import style from './style'
import { withRouter, RouteComponentProps } from 'react-router-dom'
import { formatDistance } from 'date-fns'

import { WalletContext } from '../../WalletContext'
import { useTranslation } from 'react-i18next'

// Simple cache for certificate permissions
const CERT_CACHE = new Map<string, GrantItem[]>();
import CertificateChip from '../CertificateChip'
import AppChip from '../AppChip'
import sortPermissions from './sortPermissions'
import { toast } from '../../utils/toast'
import { PermissionToken } from '@bsv/wallet-toolbox-client'
import { CloseIcon } from '../icons'
import { useAccessListKeys } from '../../pages/Dashboard/useAccessListKeys'
import { ROVING_LIST_SX } from '../../pages/Dashboard/useRovingList'
import { EmptyState } from '../art/EmptyState'
import { PermissionsArt } from '../art/PermissionsArt'

interface AppGrant {
  originator: string
  permissions: PermissionToken[]
}

// When the list is not displayed as apps, we assume that the grant is simply a Permission.
type GrantItem = AppGrant | PermissionToken

// Props for the CertificateAccessList component.
interface CertificateAccessListProps extends RouteComponentProps {
  app: string
  itemsDisplayed: string
  counterparty: string
  type: string
  limit?: number
  displayCount?: boolean
  listHeaderTitle?: string
  showEmptyList?: boolean
  canRevoke?: boolean
  onEmptyList?: () => void
}

const useStyles = makeStyles(style, {
  name: 'CertificateAccessList'
})
const CertificateAccessList: React.FC<CertificateAccessListProps> = ({
  app,
  itemsDisplayed = 'certificates',
  counterparty = '',
  type = 'certificate',
  limit,
  canRevoke = false,
  displayCount = true,
  listHeaderTitle,
  showEmptyList = false,
  onEmptyList = () => { },
  history
}) => {
  const { t } = useTranslation()

  // Build stable query key
  const queryKey = useMemo(() => JSON.stringify({ app, itemsDisplayed, counterparty, type }), [app, itemsDisplayed, counterparty, type]);
  const [grants, setGrants] = useState<GrantItem[]>([])
  /** the first look has answered (until then an empty list says nothing) */
  const [loaded, setLoaded] = useState(false)
  const [dialogOpen, setDialogOpen] = useState<boolean>(false)
  const [currentAccessGrant, setCurrentAccessGrant] = useState<PermissionToken | null>(null)
  const [currentApp, setCurrentApp] = useState<AppGrant | null>(null)
  const [dialogLoading, setDialogLoading] = useState<boolean>(false)
  const classes = useStyles()
  const { managers, adminOriginator } = useContext(WalletContext)
  const limitedGrants: GrantItem[] = useMemo(() => {
    if (limit == null) return grants                  // no limit unless defined
    const n = Math.max(0, Math.floor(limit))          // clamp & floor
    return grants.slice(0, n)
  }, [grants, limit])
  const refreshGrants = useCallback(async (force: boolean = false) => {
    try {
      if (!managers?.permissionsManager) return

      if (!force && CERT_CACHE.has(queryKey)) {
        setGrants(CERT_CACHE.get(queryKey)!);
        setLoaded(true);
        return;
      }

      // invalidate cache for this key when forcing
      if (force) {
        CERT_CACHE.delete(queryKey)
      }
      const permissions: PermissionToken[] = await managers.permissionsManager.listCertificateAccess({
        originator: app,
      })
      if (itemsDisplayed === 'apps') {
        const results = sortPermissions(permissions)
        setGrants(results)
        CERT_CACHE.set(queryKey, results)
      } else {
        setGrants(permissions)
        CERT_CACHE.set(queryKey, permissions)
      }

      setLoaded(true)
      if (permissions.length === 0) {
        onEmptyList()
      }
    } catch (error) {
      console.error(error)
      setLoaded(true)
    }
  }, [app, counterparty, type, limit, itemsDisplayed, onEmptyList, managers?.permissionsManager, queryKey])

  const revokeAccess = async (grant: PermissionToken) => {
    setCurrentAccessGrant(grant)
    setDialogOpen(true)
  }

  const revokeAllAccess = async (appGrant: AppGrant) => {
    setCurrentApp(appGrant)
    setDialogOpen(true)
  }

  // Handle revoke dialog confirmation
  const handleConfirm = async () => {
    try {
      setDialogLoading(true)

      if (currentAccessGrant) {
        await managers.permissionsManager.revokePermission(currentAccessGrant)
      } else {
        if (!currentApp || !currentApp.permissions) {
          throw new Error('Unable to revoke permissions!')
        }
        for (const permission of currentApp.permissions) {
          try {
            await managers.permissionsManager.revokePermission(permission)
          } catch (error) {
            console.error(error)
          }
        }
        setCurrentApp(null)
      }

      setCurrentAccessGrant(null)
      await refreshGrants(true)

      setDialogOpen(false)
      setDialogLoading(false)
    } catch (e: any) {
      console.error('[CertificateAccessList] Revoke failed:', e)
      toast.error(t('cert_access_list_revoke_error'))
      await refreshGrants(true) // still try to refresh
      setCurrentAccessGrant(null)
      setCurrentApp(null)
      setDialogOpen(false)
      setDialogLoading(false)
    }
  }

  const handleDialogClose = () => {
    if (dialogLoading) return // prevent closing while in-flight
    setCurrentAccessGrant(null)
    setCurrentApp(null)
    setDialogOpen(false)
  }

  useEffect(() => {
    refreshGrants()
  }, [refreshGrants])

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail || {}
      if (detail.originator && detail.originator !== app) return
      refreshGrants(true)
    }

  window.addEventListener('cert-access-changed', handler as EventListener)
  return () => window.removeEventListener('cert-access-changed', handler as EventListener)
}, [app, refreshGrants])

  // One Tab stop for the list; Up and Down move between grants. The palette's Revoke only opens the dialog.
  const isAppGrant = (grant: GrantItem): grant is AppGrant => itemsDisplayed === 'apps' && 'permissions' in grant
  const roving = useAccessListKeys(grants, {
    name: grant => (isAppGrant(grant) ? grant.originator : (grant as PermissionToken).certType) || '',
    onRevoke: canRevoke ? grant => {
      if (!isAppGrant(grant)) revokeAccess(grant as PermissionToken)
      else if (grant.permissions.length > 0 && grant.originator) revokeAllAccess(grant)
      else revokeAccess(grant.permissions[0])
    } : undefined,
  })

  if (grants.length === 0 && !showEmptyList) {
    return <></>
  }

  // Asked to show the list even when empty: say it's empty, rather than a blank list and "0 grants".
  if (grants.length === 0) {
    if (!loaded) return <></>
    return <>
      {listHeaderTitle && <Typography variant="overline" component="h3" color="text.secondary" sx={{ display: 'block', px: 2 }}>{listHeaderTitle}</Typography>}
      <EmptyState compact art={<PermissionsArt scale={0.7} />} headingComponent="p" title={app ? t('trustx_cert_list_empty_app') : t('trustx_cert_list_empty')} />
    </>
  }

  return (
    <>
      <Dialog
        open={dialogOpen}
        onClose={handleDialogClose}
        aria-labelledby='cert-access-revoke-title'
        aria-describedby='cert-access-revoke-body'
      >
        <DialogTitle id='cert-access-revoke-title'>{t('cert_access_list_revoke_dialog_title')}</DialogTitle>
        <DialogContent>
          <DialogContentText id='cert-access-revoke-body'>
            {t('cert_access_list_revoke_dialog_body')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color="primary" disabled={dialogLoading} onClick={handleDialogClose}>
            {t('cert_access_list_cancel')}
          </Button>
          <Button color="error" disabled={dialogLoading} onClick={handleConfirm} startIcon={dialogLoading ? <CircularProgress size={16} color="inherit" aria-label={t('spending_auth_list_revoking')} /> : null}>
            {t('cert_access_list_revoke')}
          </Button>
        </DialogActions>
      </Dialog>

      <List {...roving.containerProps} sx={ROVING_LIST_SX}>
        {listHeaderTitle && <ListSubheader>{listHeaderTitle}</ListSubheader>}
        {grants.map((grant, i) => (
          <React.Fragment key={i}>
            {/* Each grant is a real list item (1.3.1). */}
            {itemsDisplayed === 'apps' ? (
              <Box component="li" className={(classes as any).appList} {...roving.itemProps(i)} aria-label={(grant as AppGrant).originator}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.5em',
                    justifyContent: 'space-between',
                    paddingRight: '1em',
                    alignItems: 'center'
                  }}
                >
                  <AppChip
                    label={(grant as AppGrant).originator}
                    showDomain
                    onClick={(e: React.MouseEvent) => {
                      e.stopPropagation()
                      history.push({
                        pathname: `/dashboard/app/${encodeURIComponent((grant as AppGrant).originator)}`,
                        state: { domain: (grant as AppGrant).originator }
                      })
                    }}
                  />
                  {canRevoke && (
                    <>
                      {(grant as AppGrant).permissions.length > 0 && (grant as AppGrant).originator ? (
                        <Button
                          onClick={() => revokeAllAccess(grant as AppGrant)}
                          color="error"
                          className={(classes as any).revokeButton}
                          aria-label={t('a11y_access_revoke_all_for', { name: (grant as AppGrant).originator })}
                        >
                          {t('cert_access_list_revoke_all')}
                        </Button>
                      ) : (
                        <IconButton
                          edge="end"
                          onClick={() => revokeAccess((grant as AppGrant).permissions[0])}
                          size="large"
                          aria-label={t('a11y_chip_revoke', { name: (grant as AppGrant).originator })}
                        >
                          <CloseIcon aria-hidden />
                        </IconButton>
                      )}
                    </>
                  )}
                </div>
                <Paper elevation={4}>
                  <ListItem component="div">
                    <div className={classes.counterpartyContainer}>
                      {(grant as AppGrant).permissions.map((permission, idx) => (
                        <div className={classes.gridItem} key={idx}>
                          {/* Was a stray <h1> per grant; the type is plain text, not a page heading (1.3.1, 2.4.6). */}
                          <Typography variant="subtitle2" component="p" sx={{ overflowWrap: 'anywhere' }}>{permission.certType}</Typography>
                          <CertificateChip
                            certType={(permission as PermissionToken).certType}
                            expiry={(permission as PermissionToken).expiry}
                            canRevoke={canRevoke}
                            onRevokeClick={() => revokeAccess(permission)}
                            certVerifier={(permission as PermissionToken).verifier}
                            clickable
                            size={1.3}
                          />
                        </div>
                      ))}
                    </div>
                  </ListItem>
                </Paper>
              </Box>
            ) : (
              <Paper elevation={4} component="li" {...roving.itemProps(i)} aria-label={(grant as PermissionToken).certType}>
                <ListItem component="div" className={(classes as any).action_card}>
                  <CertificateChip
                    certType={(grant as PermissionToken).certType}
                    expiry={(grant as PermissionToken).expiry}
                    canRevoke={canRevoke}
                    onRevokeClick={() => revokeAccess(grant as PermissionToken)}
                    certVerifier={(grant as PermissionToken).verifier}
                    clickable
                    size={1.3}
                  />
                </ListItem>
              </Paper>
            )}
          </React.Fragment>
        ))}
      </List>

      {displayCount && (
        <center>
          <Typography variant="caption" component="p" color="textSecondary" sx={{ mt: 1, fontVariantNumeric: 'tabular-nums' }}>
            <i>{t('cert_access_list_total_grants', { count: grants.length, limit })}</i>
          </Typography>
        </center>
      )}
    </>
  )
}

export default withRouter(CertificateAccessList)
