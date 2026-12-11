import React, { useState, useEffect, useCallback, useContext, useMemo } from 'react';
import {
  Box,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
  CircularProgress,
  Typography
} from '@mui/material';
import makeStyles from '@mui/styles/makeStyles';
import style from './style';
import { toast } from '../../utils/toast'
import BasketChip from '../BasketChip';
import { useHistory } from 'react-router-dom/cjs/react-router-dom.min';
import AppChip from '../AppChip';
import { formatDistance } from 'date-fns';
import { WalletContext } from '../../WalletContext'
import { SkeletonList, SkeletonRegion } from '../Skeleton';
import { EmptyState } from '../art/EmptyState';
import { BasketsArt } from '../art/BasketsArt';
import { EMPTY_ART_HEIGHT } from '../art/EmptyState';
import { PermissionsArt } from '../art/PermissionsArt';
import { useTranslation } from 'react-i18next';
import { useAccessListKeys } from '../../pages/Dashboard/useAccessListKeys';
import { ROVING_LIST_SX } from '../../pages/Dashboard/useRovingList';
// Simple in-memory cache for basket permissions
const BASKET_CACHE = new Map<string, PermissionToken[]>();
import { PermissionToken } from '@bsv/wallet-toolbox-client';

const useStyles = makeStyles(style, {
  name: 'BasketAccessList'
});

interface BasketAccessListProps {
  app?: string;
  basket?: string;
  itemsDisplayed?: 'baskets' | 'apps';
  showEmptyList?: boolean;
  canRevoke?: boolean;
  limit?: number;
}

/**
 * A component for displaying a list of basket permissions as apps with access to a basket, or baskets an app can access.
 */
const BasketAccessList: React.FC<BasketAccessListProps> = ({
  app,
  basket,
  itemsDisplayed = 'baskets',
  showEmptyList = false,
  canRevoke = false,
  limit = 10
}) => {
  const { t } = useTranslation();

  // Validate params
  if (itemsDisplayed === 'apps' && app) {
    const e = new Error('Error in BasketAccessList: apps cannot be displayed when providing an app param! Please provide a valid basket instead.');
    throw e;
  }
  if (itemsDisplayed === 'baskets' && basket) {
    const e = new Error('Error in BasketAccessList: baskets cannot be displayed when providing a basket param! Please provide a valid app domain instead.');
    throw e;
  }

  const { managers, adminOriginator } = useContext(WalletContext);

  // Build a stable cache key
  const queryKey = useMemo(() => JSON.stringify({ app, basket, itemsDisplayed, limit }), [app, basket, itemsDisplayed, limit]);
  const [loading, setLoading] = useState<boolean>(true);
  const [listHeaderTitle, setListHeaderTitle] = useState<string | null>(null);

  const [grants, setGrants] = useState<PermissionToken[]>([]);
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [currentAccessGrant, setCurrentAccessGrant] = useState<PermissionToken | null>(null);
  const [dialogLoading, setDialogLoading] = useState<boolean>(false);
  const classes = useStyles();
  const history = useHistory();

  const fetchPermissions = useCallback(async () => {
    if (!managers || !adminOriginator) return;
    // Return cached data if available
    if (BASKET_CACHE.has(queryKey)) {
      setGrants(BASKET_CACHE.get(queryKey)!);
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      // Call the listBasketAccess API with the appropriate parameters
      // If we are displaying baskets, we need to provide the app param
      // If we are displaying apps, we need to provide the basket param
       const normalizedApp = app ? app.replace(/^https?:\/\//, '') : app;
      const tokens = await managers.permissionsManager.listBasketAccess({
        basket: basket,
        originator: app
      })

      // Transform tokens into grants with necessary display properties
      const grants = tokens.map((token: PermissionToken) => {
        // Extract the domain from the token
        const domain = token.originator || 'unknown';

        return {
          ...token,
          domain,
          basket: (token as any).basketName, // TODO: Update permission token type in wallet toolbox!
        };
      });

      setGrants(grants);
      // cache for future
      BASKET_CACHE.set(queryKey, grants);
      if (grants.length === 0) {
        setListHeaderTitle(t('basket_access_list_no_grants_found'));
      }
    } catch (error) {
      console.error('Failed to refresh grants:', error);
      console.error('[BasketAccessList] Load failed:', error);
      toast.error(t('basket_access_list_load_error'));
    } finally {
      setLoading(false);
    }
  }, [app, basket, limit, managers, adminOriginator, queryKey]);

  const revokeAccess = async (grant?: PermissionToken) => {
    try {
      setDialogLoading(true);
      if (grant) {
        // Revoke the specific grant passed as parameter
        await managers.permissionsManager.revokePermission(grant);
      } else if (currentAccessGrant) {
        // Revoke the current access grant from dialog
        await managers.permissionsManager.revokePermission(currentAccessGrant);
      }
      BASKET_CACHE.delete(queryKey);
      // Refresh the list after revoking
      await fetchPermissions();
    } catch (error) {
      console.error('Failed to revoke access:', error);
      // Announce the failure instead of failing silently (4.1.3).
      toast.error(t('a11y_access_revoke_failed'));
    } finally {
      setDialogLoading(false);
      setDialogOpen(false);
      setCurrentAccessGrant(null);
    }
  };

  const openRevokeDialog = (grant: PermissionToken) => {
    setCurrentAccessGrant(grant);
    setDialogOpen(true);
  };

  const handleConfirm = async () => {
    await revokeAccess();
  };

  const handleDialogClose = () => {
    setCurrentAccessGrant(null);
    setDialogOpen(false);
  };

  useEffect(() => {
    fetchPermissions();
  }, [fetchPermissions]);

  // One Tab stop for the list; Up and Down move between grants. The palette's Revoke only opens the dialog.
  const roving = useAccessListKeys(loading ? [] : grants, {
    name: grant => (itemsDisplayed === 'apps' ? grant.originator : grant.basketName) || '',
    onRevoke: canRevoke ? openRevokeDialog : undefined,
  });

  if (loading) {
    return (
      <SkeletonRegion label={t('basket_access_list_loading')}><SkeletonList count={3} trailing={false} /></SkeletonRegion>
    );
  }

  if (grants.length === 0 && !showEmptyList) {
    return (<></>);
  }

  return (
    <>
      <Dialog
        open={dialogOpen}
        onClose={dialogLoading ? undefined : handleDialogClose}
        aria-labelledby='basket-access-revoke-title'
        aria-describedby='basket-access-revoke-body'
      >
        <DialogTitle id='basket-access-revoke-title' color='textPrimary'>
          {t('basket_access_list_revoke_dialog_title')}
        </DialogTitle>
        <DialogContent>
          <DialogContentText id='basket-access-revoke-body'>
            {t('basket_access_list_revoke_dialog_body')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            color='primary'
            disabled={dialogLoading}
            onClick={handleDialogClose}
          >
            {t('basket_access_list_cancel')}
          </Button>
          <Button
            color='error'
            disabled={dialogLoading}
            onClick={handleConfirm}
          >
            {dialogLoading ? <CircularProgress size={24} color='inherit' aria-label={t('spending_auth_list_revoking')} /> : t('basket_access_list_revoke')}
          </Button>
        </DialogActions>
      </Dialog>
      {/* Nothing granted: the empty state, still announced as a status (4.1.3). */}
      {grants.length === 0 && (
        <Box role='status'>
          <EmptyState compact art={<BasketsArt scale={0.8} />} artHeight={EMPTY_ART_HEIGHT} headingComponent='h3'
            title={listHeaderTitle || (itemsDisplayed === 'apps' ? t('basket_empty_apps_title') : t('basket_empty_title'))}
            body={itemsDisplayed === 'apps' ? t('basket_empty_apps_body') : t('basket_empty_body')} />
        </Box>
      )}
      <Box className={classes.basketContainer} role='list' {...roving.containerProps} sx={ROVING_LIST_SX}>
        {grants.map((grant, i) => (
          <React.Fragment key={i}>
            {itemsDisplayed === 'apps' && (
              <div className={classes.basketContainer} role='listitem' {...roving.itemProps(i)} aria-label={grant.originator}>
                <AppChip
                  label={grant.originator}
                  showDomain
                  onClick={(e: React.MouseEvent) => {
                    e.stopPropagation();
                    history.push({
                      pathname: `/dashboard/app/${encodeURIComponent(grant.originator)}`,
                      state: {
                        domain: grant.originator
                      }
                    });
                  }}
                  onCloseClick={canRevoke ? () => { openRevokeDialog(grant); } : undefined}
                  backgroundColor='default'
                  expires={grant.expiry ? formatDistance(new Date(grant.expiry * 1000), new Date(), { addSuffix: true }) : undefined}
                />
              </div>
            )}

            {itemsDisplayed !== 'apps' && (
              <div style={{ marginRight: '0.4em' }} role='listitem' {...roving.itemProps(i)} aria-label={grant.basketName}>
                <BasketChip
                  basketId={grant.basketName}
                  // lastAccessed={grant.tags?.lastAccessed} // How can we get this data?
                  domain={grant.originator}
                  clickable
                  expires={grant.expiry ? formatDistance(new Date(grant.expiry * 1000), new Date(), { addSuffix: true }) : undefined}
                  onCloseClick={canRevoke ? () => openRevokeDialog(grant) : undefined}
                  canRevoke={canRevoke}
                />
              </div>
            )}
          </React.Fragment>
        ))}
      </Box>
    </>
  );
};

export default BasketAccessList;
