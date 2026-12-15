import React, { useState, useEffect, useCallback, useContext, useMemo, useRef } from 'react';
import { useHistory } from 'react-router-dom';
import {
  List,
  ListItem,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
  Typography,
  ListSubheader,
  Divider,
  CircularProgress,
  Box,
} from '@mui/material';
import makeStyles from '@mui/styles/makeStyles';
import { EMPTY_ART_HEIGHT, EmptyState } from '../art/EmptyState';
import { PermissionsArt } from '../art/PermissionsArt';
import { alpha } from '@mui/material/styles';
import { toast } from '../../utils/toast'
import { formatDistance } from 'date-fns';
import { useTranslation } from 'react-i18next';

// Local components & utilities
import ProtoChip from '../ProtoChip';
import AppChip from '../AppChip';
import CounterpartyChip from '../CounterpartyChip';

// Wallet context (replace with the actual path)
import { WalletContext } from '../../WalletContext';
import { PermissionToken } from '@bsv/wallet-toolbox-client';
import { useAccessListKeys } from '../../pages/Dashboard/useAccessListKeys';
import { ROVING_LIST_SX } from '../../pages/Dashboard/useRovingList';
import { SkeletonList, SkeletonRegion } from '../Skeleton';
/* -------------------------------------------------------------------------- */
/*                              Types & Helpers                               */
/* -------------------------------------------------------------------------- */

/**
 * Grouped permission when the list is rendered in **app‑centric** view
 */
interface AppPermissionGroup {
  /** Application (originator) domain */
  originator: string;
  /** All permissions for this application (unique counterparties) */
  permissions: PermissionToken[];
}

/**
 * Grouped permission when the list is rendered in **protocol‑centric** view
 */
interface ProtocolPermissionGroup {
  /** Protocol identifier (e.g. "todo tokens") */
  protocolName: string;
  /** Associated security level */
  securityLevel: number;
  /** All permissions for this protocol/security level (unique counterparties) */
  permissions: PermissionToken[];
  /** Preserved original app name for display consistency */
  _displayOriginator?: string;
}

/**
 * Union type to cover both grouping modes so we can share state easily
 */
type PermissionGroup = AppPermissionGroup | ProtocolPermissionGroup;

/**
 * Props for <ProtocolPermissionList />
 */
export interface ProtocolPermissionListProps {
  /** App domain to filter permissions by (mutually exclusive with `protocol`) */
  app?: string;
  /** Maximum number of groups to display */
  limit?: number;
  /** Protocol ID to filter permissions by (mutually exclusive with `app`) */
  protocol?: string;
  /** Optional security level filter */
  securityLevel?: number;
  /** Counter‑party DID / address to filter by */
  counterparty?: string;
  /** Choose whether the list is grouped by protocol or by application */
  itemsDisplayed?: 'protocols' | 'apps';
  /** Show revoke buttons */
  canRevoke?: boolean;
  /** Display a numeric total below the list */
  displayCount?: boolean;
  /** Optional header text */
  listHeaderTitle?: string;
  /** Render an empty placeholder instead of returning `null` */
  showEmptyList?: boolean;
  /** Make the list items clickable */
  clickable?: boolean;
  /** Callback when the list is empty (e.g. collapse parent) */
  onEmptyList?: () => void;
}

/* -------------------------------------------------------------------------- */
/*                                 Styles                                      */
/* -------------------------------------------------------------------------- */

// NOTE: replace – or extend – with your own JSS if you have an existing
// `./style` export you want to build upon.
const CARD_SX = { bgcolor: 'background.paper' } as const
/** Revoke as a pill: a soft red fill that deepens on hover. */
// On light surfaces the tint pulls the red under 4.5:1, so the words take the darker red there.
const REVOKE_SX = {
  bgcolor: (theme: any) => alpha(theme.palette.error.main, 0.1),
  color: (theme: any) => theme.palette.mode === 'light' ? theme.palette.error.dark : theme.palette.error.main,
  '&:hover': { bgcolor: (theme: any) => alpha(theme.palette.error.main, 0.16) },
} as const

const useStyles = makeStyles(() => ({
  // Each permission on its own soft card (no rules between rows); the cards stack with a small gap.
  appList: {
    listStyle: 'none',
    padding: '16px',
    borderRadius: 16,
    marginBottom: 10,
  },
  // One row per person or app, stacked.
  counterpartyContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    width: '100%',
  },
  gridItem: {
    flex: '0 0 auto',
  },
  revokeButton: {
    textTransform: 'none',
    borderRadius: 999,
    padding: '4px 14px',
    fontWeight: 600,
  },
  buttonProgress: {
    marginLeft: '8px',
    position: 'relative',
  },
}));

/* -------------------------------------------------------------------------- */
/*                                Utilities                                    */
/* -------------------------------------------------------------------------- */

/**
 * Groups permissions by **application domain** (originator). Only one permission
 * is kept per counter‑party to avoid duplicates.
 */
function groupPermissionsByApp(tokens: PermissionToken[]): AppPermissionGroup[] {
  const map = new Map<string, PermissionToken[]>();

  tokens.forEach((token) => {
    const key = token.originator;

    const list = map.get(key) ?? [];
    // Only add if this counterparty hasn't already been seen for the app
    if (!list.some((p) => p.txid === token.txid && p.outputIndex === token.outputIndex)) {
      list.push(token);
      map.set(key, list);
    }
  });

  return Array.from(map.entries()).map(([originator, permissions]) => ({
    originator,
    permissions,
  }));
}

/**
 * Groups permissions by **protocol & security level**. Only one permission is
 * kept per counter‑party to avoid duplicates.
 */
function groupPermissionsByProtocol(tokens: PermissionToken[]): ProtocolPermissionGroup[] {
  // Composite key ensures uniqueness for protocol + security level combo
  const map = new Map<string, ProtocolPermissionGroup>();

  tokens.forEach((token) => {
    const key = JSON.stringify({ protocol: token.protocol, securityLevel: token.securityLevel });

    let entry = map.get(key);
    if (!entry) {
      entry = {
        protocolName: token.protocol,
        securityLevel: token.securityLevel ?? 0,
        permissions: [],
      };
      map.set(key, entry);
    }

    // Deduplicate by counterparty
    if (!entry.permissions.some((p) => p.txid === token.txid && p.outputIndex === token.outputIndex)) {
      entry.permissions.push(token);
    }
  });

  return Array.from(map.values());
}

/* -------------------------------------------------------------------------- */
/*                            Simple In-Memory Cache                           */
/* -------------------------------------------------------------------------- */
// Keyed by a JSON-stringified query descriptor
const PERM_CACHE = new Map<string, PermissionGroup[]>();

type RevokedOutpoint = { txid?: string; outputIndex?: number; counterparty?: string };

/* -------------------------------------------------------------------------- */
/*                              Main Component                                 */
/* -------------------------------------------------------------------------- */

/**
 * Lists protocol‑permission relationships (either: which apps can access a
 * protocol, **or** which protocols an app has access to). Fully typed with strict
 * deduplication and predictable rendering.
 */
const ProtocolPermissionList: React.FC<ProtocolPermissionListProps> = ({
  app,
  limit,
  protocol,
  securityLevel,
  counterparty,
  itemsDisplayed = 'protocols',
  clickable = false,
  canRevoke = false,
  displayCount = true,
  listHeaderTitle,
  showEmptyList = false,
  onEmptyList = () => {
    /* noop */
  },
}) => {
  const { t } = useTranslation();
  /* ---------------------------- Memo Key ---------------------------- */
  const queryKey = useMemo(
    () =>
      JSON.stringify({ app, protocol, securityLevel, counterparty, itemsDisplayed, limit }),
    [app, protocol, securityLevel, counterparty, itemsDisplayed, limit]
  );

  /* ---------------------------- Runtime state ---------------------------- */
  const [perms, setPerms] = useState<PermissionGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogLoading, setDialogLoading] = useState(false);
  const [toRevoke, setToRevoke] = useState<PermissionToken | PermissionGroup | null>(null);
  const refreshDebounceRef = useRef<number | null>(null);
  const recentlyRevokedRef = useRef<Map<string, number>>(new Map());
  const REVOKE_TTL_MS = 2 * 60 * 1000;

  /* ----------------------------- Context ------------------------------ */
  const { managers } = useContext(WalletContext);

  /* -----------------------------  Hooks  ------------------------------ */
  const classes = useStyles();
  const history = useHistory();

  /* ---------------------------  Helpers  ----------------------------- */
  const refreshPerms = useCallback(async (opts?: { force?: boolean }) => {
    if (!managers?.permissionsManager) return;

    const force = !!opts?.force;

    // Return cached results if present
    if (!force && PERM_CACHE.has(queryKey)) {
      setPerms(PERM_CACHE.get(queryKey)!);
      return;
    }

    if (force) {
      PERM_CACHE.delete(queryKey);
    }

    try {
      setLoading(true);
      // Fetch permission tokens from wallet SDK
      const normalizedApp = app ? app.replace(/^https?:\/\//, '') : app;
      const rawAll = await managers.permissionsManager.listProtocolPermissions({
        originator: normalizedApp,
        // privileged: false, // TODO: add support at the component level
        protocolName: protocol,
        protocolSecurityLevel: securityLevel,
        counterparty
      });

      const now = Date.now();
      for (const [k, ts] of recentlyRevokedRef.current.entries()) {
        if (now - ts > REVOKE_TTL_MS) recentlyRevokedRef.current.delete(k);
      }

      const raw = rawAll.filter(t => {
        const key = `${t.txid}.${t.outputIndex}`;
        const ts = recentlyRevokedRef.current.get(key);
        return !ts || now - ts > REVOKE_TTL_MS;
      });

      // Group & optionally limit results
      const grouped: PermissionGroup[] =
        itemsDisplayed === 'apps'
          ? groupPermissionsByApp(raw)
          : groupPermissionsByProtocol(raw);

      const finalGroups = limit ? grouped.slice(0, limit) : grouped;
      setPerms(finalGroups);
      // Cache the result
      PERM_CACHE.set(queryKey, finalGroups);
      if (grouped.length === 0) onEmptyList();
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false);
    }
  }, [managers?.permissionsManager, queryKey, app, protocol, securityLevel, counterparty, limit, itemsDisplayed, onEmptyList]);

  /**
   * Optimistically update the UI by removing revoked permissions from the current state
   * without refetching from the API. This provides instant feedback to the user.
   */
  const updateUIAfterRevoke = useCallback((revokedPermissions: PermissionToken[]) => {
    if (revokedPermissions.length === 0) return;

    const now = Date.now();
    for (const revoked of revokedPermissions) {
      if (revoked?.txid && typeof revoked.outputIndex === 'number') {
        recentlyRevokedRef.current.set(`${revoked.txid}.${revoked.outputIndex}`, now);
      }
    }

    const updatedPerms = perms.map(group => {
      if (isAppGroup(group) || isProtocolGroup(group)) {
        // For grouped permissions, filter out revoked ones
        const remainingPermissions = group.permissions.filter(perm =>
          !revokedPermissions.some(revoked =>
            revoked.txid === perm.txid && revoked.outputIndex === perm.outputIndex && revoked.counterparty === perm.counterparty
          )
        );

        // If no permissions remain in this group, it will be filtered out below
        return {
          ...group,
          permissions: remainingPermissions
        };
      } else {
        // This should never happen with current types, but handle individual permissions
        // by treating the group as a PermissionToken
        const permissionToken = group as PermissionToken;
        const shouldRemove = revokedPermissions.some(revoked =>
          revoked.txid === permissionToken.txid && revoked.outputIndex === permissionToken.outputIndex && revoked.counterparty === permissionToken.counterparty
        );
        return shouldRemove ? null : group;
      }
    }).filter((group): group is PermissionGroup => {
      // Remove null entries and groups with no remaining permissions
      if (!group) return false;
      if (isAppGroup(group) || isProtocolGroup(group)) {
        return group.permissions.length > 0;
      }
      return true;
    });

    setPerms(updatedPerms);
    PERM_CACHE.delete(queryKey);

    // Check if list is now empty and call callback
    if (updatedPerms.length === 0) {
      onEmptyList();
    }
  }, [perms, queryKey, onEmptyList]);

  const openRevokeDialog = (item: PermissionToken | PermissionGroup) => {
    setToRevoke(item);
    setDialogOpen(true);
  };

  const handleConfirmRevoke = async () => {
    if (!managers?.permissionsManager || !toRevoke) return;

    // Store the original permissions for potential rollback
    const originalPerms = [...perms];
    const revokedPermissions: PermissionToken[] = [];

    try {
      setDialogLoading(true);

      if ('permissions' in toRevoke) {
        console.log('revoking group', toRevoke)
        // Revoke permissions sequentially to avoid overwhelming the service
        const results = [];
        for (const perm of toRevoke.permissions) {
          try {
            console.log('revoking individual permission in group:', perm.txid)
            await managers.permissionsManager.revokePermission(perm);
            console.log('successfully revoked:', perm.txid)
            results.push({ success: true, permission: perm });
            revokedPermissions.push(perm);
          } catch (error) {
            console.error('failed to revoke permission:', perm.txid, error);
            results.push({ success: false, permission: perm, error });
            // Continue with other permissions even if one fails
          }
        }

        const failed = results.filter(r => !r.success);
        if (failed.length > 0) {
          console.warn(`${failed.length} out of ${results.length} permissions failed to revoke`);
        }
      } else {
        console.log('revoking single permission', toRevoke)
        await managers.permissionsManager.revokePermission(toRevoke);
        revokedPermissions.push(toRevoke);
      }

      // Optimistically update the UI by removing revoked permissions
      updateUIAfterRevoke(revokedPermissions);

      try {
        const originator = app
          ? app.replace(/^https?:\/\//, '')
          : revokedPermissions[0]?.originator;

        window.dispatchEvent(new CustomEvent('protocol-permissions-changed', {
          detail: {
            op: 'revoke',
            originator,
            protocolID: protocol,
            protocolSecurityLevel: securityLevel,
            counterparty,
            revoked: revokedPermissions.map(p => ({
              txid: p.txid,
              outputIndex: p.outputIndex,
              counterparty: p.counterparty
            }))
          }
        }))
      } catch {
      }

    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : 'unknown error';
      console.error('[ProtocolPermissionList] Revoke failed:', errorMessage);
      toast.error('Access may still be active. Try again.');
      // Rollback to original state on error
      setPerms(originalPerms);
      PERM_CACHE.delete(queryKey);
      refreshPerms({ force: true });
    } finally {
      setDialogLoading(false);
      setDialogOpen(false);
      setToRevoke(null);
    }
  };

  /* ---------------------------- Lifecycle ---------------------------- */
  useEffect(() => {
    refreshPerms();
  }, [refreshPerms]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail || {}

      if (app) {
        const norm = app.replace(/^https?:\/\//, '')
        const detailOriginator = typeof detail.originator === 'string'
          ? detail.originator.replace(/^https?:\/\//, '')
          : undefined
        if (detailOriginator && detailOriginator !== norm) return
      }

      if (protocol && detail.protocolID && detail.protocolID !== protocol) return
      if (typeof securityLevel === 'number' && typeof detail.protocolSecurityLevel === 'number' && detail.protocolSecurityLevel !== securityLevel) return
      if (counterparty && detail.counterparty && detail.counterparty !== counterparty) return

      const revoked: RevokedOutpoint[] = Array.isArray(detail.revoked) ? detail.revoked : []
      if (revoked.length) {
        const now = Date.now()
        for (const r of revoked) {
          if (!r?.txid || typeof r.outputIndex !== 'number') continue
          recentlyRevokedRef.current.set(`${r.txid}.${r.outputIndex}`, now)
        }
        setPerms(prev => {
          const next = prev
            .map(group => {
              if (isAppGroup(group) || isProtocolGroup(group)) {
                const remaining = group.permissions.filter(p => {
                  const match = revoked.some(r => {
                    if (!r?.txid || typeof r.outputIndex !== 'number') return false
                    if (p.txid !== r.txid || p.outputIndex !== r.outputIndex) return false
                    if (typeof r.counterparty === 'string' && p.counterparty !== r.counterparty) return false
                    return true
                  })
                  return !match
                })
                return { ...group, permissions: remaining }
              }
              return group
            })
            .filter(g => {
              if (isAppGroup(g) || isProtocolGroup(g)) return g.permissions.length > 0
              return true
            })
          return next
        })
        PERM_CACHE.delete(queryKey)
      }

      if (refreshDebounceRef.current) {
        window.clearTimeout(refreshDebounceRef.current)
      }

      refreshDebounceRef.current = window.setTimeout(() => {
        PERM_CACHE.delete(queryKey)
        refreshPerms({ force: true })
      }, 600)
    }

    window.addEventListener('protocol-permissions-changed', handler as EventListener)
    return () => {
      window.removeEventListener('protocol-permissions-changed', handler as EventListener)
      if (refreshDebounceRef.current) {
        window.clearTimeout(refreshDebounceRef.current)
        refreshDebounceRef.current = null
      }
    }
  }, [app, counterparty, protocol, queryKey, refreshPerms, securityLevel]);

  /* ------------------------ Keyboard and ⌘K palette ------------------------ */
  // One Tab stop for the list; Up and Down move between groups. The palette's Revoke only opens the dialog below.
  const shownGroups = loading ? [] : perms.filter(group => (itemsDisplayed === 'apps' && isAppGroup(group)) || (itemsDisplayed === 'protocols' && isProtocolGroup(group)));
  // When a permission ends: none (0, it never does) shows nothing; past ones say so.
  const expiryText = (expiry: number) => {
    if (!expiry || expiry <= 0) return undefined
    const at = new Date(expiry * 1000)
    const when = formatDistance(at, new Date(), { addSuffix: true })
    return at.getTime() < Date.now() ? t('perms_expired', { when }) : when
  }
  const roving = useAccessListKeys(shownGroups, {
    name: group => (isAppGroup(group) ? group.originator : isProtocolGroup(group) ? group.protocolName : ''),
    onRevoke: canRevoke ? group => openRevokeDialog(group) : undefined,
  });
  const rowProps = (group: PermissionGroup) => roving.itemProps(shownGroups.indexOf(group));

  /* ---------------------------- Early exit ---------------------------- */
  if (perms.length === 0 && !showEmptyList) return null;

  /* ---------------------------  Render  ------------------------------ */
  return (
    <>
      {/* ---------------- Revoke confirmation dialog ---------------- */}
      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        aria-labelledby="protocol-permission-revoke-title"
        aria-describedby="protocol-permission-revoke-body"
      >
        <DialogTitle id="protocol-permission-revoke-title" color="textPrimary">Revoke access?</DialogTitle>
        <DialogContent>
          <DialogContentText id="protocol-permission-revoke-body" color="textSecondary">
            The app can ask for this access again the next time you use it.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color="primary" disabled={dialogLoading} onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button
            color="error"
            disabled={dialogLoading}
            onClick={handleConfirmRevoke}
            startIcon={dialogLoading ? <CircularProgress size={16} color="inherit" aria-label={t('spending_auth_list_revoking')} /> : null}
          >
            Revoke access
          </Button>
        </DialogActions>
      </Dialog>

      {/* ------------------------- Permission list ------------------------- */}
      <List {...roving.containerProps} sx={ROVING_LIST_SX}>
        {listHeaderTitle && <ListSubheader>{listHeaderTitle}</ListSubheader>}

        {/* Nothing yet (when asked to show the list anyway): the same empty state as the other tabs. */}
        {!loading && perms.length === 0 && showEmptyList && <Box component="li" role="status" sx={{ listStyle: 'none' }}>
          <EmptyState compact art={<PermissionsArt scale={0.7} />} artHeight={EMPTY_ART_HEIGHT} headingComponent="h3"
            title={itemsDisplayed === 'apps' ? t('proto_list_empty_apps_title') : t('proto_list_empty_title')}
            body={itemsDisplayed === 'apps' ? t('proto_list_empty_apps_body') : t('proto_list_empty_body')} />
        </Box>}
        {loading ? (
          <Box component="li" sx={{ listStyle: 'none' }}><SkeletonRegion label="Loading permissions…"><SkeletonList count={3} trailing={false} /></SkeletonRegion></Box>
        ) : (
          perms.map((group, i) => (
            <React.Fragment key={i}>
              {/* --------------------------------------------------------- */}
              {/*                       APP‑CENTRIC                        */}
              {/* --------------------------------------------------------- */}
              {itemsDisplayed === 'apps' && isAppGroup(group) && (
                <Box component="li" className={classes.appList} sx={CARD_SX} key={`app-group-${group.originator}`} {...rowProps(group)} aria-label={group.originator}>
                  {/* Group header (App domain) */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5em', justifyContent: 'space-between', alignItems: 'center' }}>
                    <AppChip
                      backgroundColor="default"
                      label={group.originator}
                      showDomain
                      onClick={(e: React.MouseEvent) => {
                        e.stopPropagation();
                        history.push({ 
                          pathname: `/dashboard/app/${encodeURIComponent(group.originator)}`,
                          state: { 
                            domain: group.originator,
                            appName:group.originator },
                        });
                      }}
                    />

                    {canRevoke && (
                      <Button
                        onClick={() => openRevokeDialog(group)}
                        color="error"
                        size="small"
                        className={classes.revokeButton}
                        sx={REVOKE_SX}
                        aria-label={group.permissions.length > 1
                          ? t('a11y_access_revoke_all_for', { name: group.originator })
                          : t('a11y_chip_revoke', { name: group.originator })}
                      >
                        {group.permissions.length > 1 ? t('cert_access_list_revoke_all') : t('cert_access_list_revoke')}
                      </Button>
                    )}
                  </div>

                  {/* Counter‑parties within the app group */}
                  <Box sx={{ pt: 1.5 }}>
                    <div className={classes.counterpartyContainer}>
                      {group.permissions
                        .filter((x) => x.counterparty)
                        .map((permission) => (
                          <div className={classes.gridItem} key={`${permission.counterparty}-${permission.txid}`}>
                            <CounterpartyChip
                              counterparty={permission.counterparty!}
                              showLabel={false}
                              size={1.1}
                              expires={expiryText(permission.expiry)}
                              onCloseClick={() => openRevokeDialog(permission)}
                              clickable
                              canRevoke={canRevoke}
                            />
                          </div>
                        ))}
                    </div>
                  </Box>
                </Box>
              )}

              {/* --------------------------------------------------------- */}
              {/*                     PROTOCOL‑CENTRIC                      */}
              {/* --------------------------------------------------------- */}
              {itemsDisplayed === 'protocols' && isProtocolGroup(group) && (
                <Box component="li" className={classes.appList} sx={CARD_SX} key={`protocol-${group.protocolName}-${group.securityLevel}`} {...rowProps(group)} aria-label={group.protocolName}>
                  {/* Group header (Protocol) */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5em', justifyContent: 'space-between', alignItems: 'center' }}>
                    <ProtoChip
                      backgroundColor="default"
                      protocolID={group.protocolName}
                      securityLevel={group.securityLevel}
                      originator={group._displayOriginator || group.permissions[0].originator}
                      clickable={clickable}
                      canRevoke={false}
                    />

                    {canRevoke && (
                      <Button
                        onClick={() => openRevokeDialog(group)}
                        color="error"
                        size="small"
                        className={classes.revokeButton}
                        sx={REVOKE_SX}
                        aria-label={group.permissions.length > 1
                          ? t('a11y_access_revoke_all_for', { name: group.protocolName })
                          : t('a11y_chip_revoke', { name: group.protocolName })}
                      >
                        {group.permissions.length > 1 ? t('cert_access_list_revoke_all') : t('cert_access_list_revoke')}
                      </Button>
                    )}
                  </div>

                  {/* Counterparties (or apps if `counterparty` filter is provided) */}
                  <Box key={group.permissions[0].txid} sx={{ pt: 1.5 }}>
                    <div className={classes.counterpartyContainer}>
                      {group.permissions.map((permission) => (
                        <div className={classes.gridItem} key={`${permission.counterparty}-${permission.txid}`}>
                          {counterparty ? (
                            <AppChip
                              backgroundColor="default"
                              label={permission.originator}
                              showDomain
                              key={`app-${permission.txid}-${permission.originator}`}
                              onClick={(e: React.MouseEvent) => {
                                e.stopPropagation();
                                history.push(`/dashboard/app/${encodeURIComponent(permission.originator)}`, {
                                  state: { domain: permission.originator },
                                });
                              }}
                              onCloseClick={() => openRevokeDialog(permission)}
                            />
                          ) : (
                            <CounterpartyChip
                              counterparty={permission.counterparty!}
                              showLabel={false}
                              size={1.1}
                              expires={expiryText(permission.expiry)}
                              onCloseClick={() => openRevokeDialog(permission)}
                              clickable
                              canRevoke={canRevoke}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </Box>
                </Box>
              )}
            </React.Fragment>
          ))
        )}
      </List>

      {/* ------------------------- Footer – total count ------------------------- */}
      {displayCount && (
        <center>
          <Typography variant="caption" component="p" color="textSecondary" sx={{ mt: 1, fontVariantNumeric: 'tabular-nums' }}>
            {t('proto_list_count', { count: perms.reduce((n, group) => n + group.permissions.length, 0) })}
          </Typography>
        </center>
      )}
    </>
  );
};

export default ProtocolPermissionList;

/* -------------------------------------------------------------------------- */
/*                          Type‑Guard Helper Fns                              */
/* -------------------------------------------------------------------------- */
function isAppGroup(group: PermissionGroup): group is AppPermissionGroup {
  return (group as AppPermissionGroup).originator !== undefined;
}

function isProtocolGroup(group: PermissionGroup): group is ProtocolPermissionGroup {
  return (group as ProtocolPermissionGroup).protocolName !== undefined;
}
