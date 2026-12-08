import React, { useEffect, useState, useContext } from 'react';
import { Button, Typography, Grid, Link, Paper, Box } from '@mui/material';

import { useHistory, useParams, useLocation } from 'react-router-dom';
import { toast } from '../../../utils/toast'
import { useTranslation } from 'react-i18next';
import { deterministicImage } from '../../../utils/deterministicImage';
import PageHeader from '../../../components/PageHeader';
import { WalletContext } from '../../../WalletContext';
import { UserContext } from '../../../UserContext';
import { WalletOutput } from '@bsv/sdk';
import BasketAccessList from '../../../components/BasketAccessList';
import { RegistryClient } from '@bsv/sdk';
import { DownloadOutlineIcon } from '../../../components/icons'
import CopyButton from '../../../components/CopyButton';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
// Placeholder type for basket details - adjust based on actual SDK response
interface BasketDetails {
  id: string;
  name: string;
  description: string;
  documentationURL?: string;
  iconURL?: string;
  originator?: string; // Or relevant identifier
}

/**
 * Display the access information for a particular basket.
 */
const BasketAccess: React.FC = () => {
  const { basketId } = useParams<{ basketId: string }>();
  const history = useHistory();
  useBackCommand(history);
  const { t } = useTranslation();
  const location = useLocation<{
    id?: string;
    name?: string;
    description?: string;
    iconURL?: string;
    documentationURL?: string;
  }>();
  const { managers, adminOriginator, settings } = useContext(WalletContext);
  const { onDownloadFile } = useContext(UserContext);

  const [basketDetails, setBasketDetails] = useState<BasketDetails | null>(null);
  const [itemsInBasket, setItemsInBasket] = useState<WalletOutput[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchBasketData = async () => {
      if (!managers.permissionsManager || !basketId) return;

      setLoading(true);
      setError(null);
      try {
      const registrant = new RegistryClient(managers.permissionsManager, undefined, adminOriginator)
        // We don't need to call listBasketAccess here since BasketAccessList component handles that
        // The BasketAccessList component will fetch and display permissions for this basket
        // Update the itemsInBasket state with the outputs
        const { outputs } = await managers.permissionsManager.listOutputs({
          basket: basketId,
          includeTags: true,
          include: 'entire transactions'
        }, adminOriginator)

        // Type assertion is needed since permissions and outputs may have different structures
        setItemsInBasket(outputs as WalletOutput[])

        // --- Get Basket Details --- 
        // First check if we already have the details in the router state
        if (location.state && location.state.id === basketId) {
          // Use the data passed via router state
          setBasketDetails({
            id: basketId,
            // No name: the full id, not a cut-off one; no description: none shown.
            name: location.state.name || basketId,
            description: location.state.description || '',
            documentationURL: location.state.documentationURL,
            iconURL: location.state.iconURL,
          });
        }
        else {
          const trustedEntities = settings.trustSettings.trustedCertifiers.map(x => x.identityKey)
          const results = await registrant.resolve('basket', {
            basketID: basketId,
            registryOperators: trustedEntities
          })
          let mostTrustedIndex = 0
          let maxTrustPoints = 0
          for (let i =0; i < results.length; i++){
            const resultTrustLevel = settings.trustSettings.trustedCertifiers.find(x => x.identityKey === results[i].registryOperator)?.trust || 0
            if(resultTrustLevel > maxTrustPoints)
            {
              mostTrustedIndex = i
              maxTrustPoints = resultTrustLevel
            }
          }
          // Not in the registry: the raw id as the name, and no description or link.
          const basket = results[mostTrustedIndex]
          const placeholderDetails: BasketDetails = {
            id: basketId,
            name: basket?.name || basketId,
            description: basket?.description || '',
            documentationURL: basket?.documentationURL,
            iconURL: basket?.iconURL,
          };
          setBasketDetails(placeholderDetails);
        }

      } catch (err: any) {
        console.error('Failed to fetch basket data:', err);
        setError(`Couldn't load basket data: ${err.message}`);
        console.error('[BasketAccess] Load failed:', err);
        toast.error("Couldn't load basket data");
         // No placeholder text or made-up links: just the id.
         const placeholderDetails: BasketDetails = {
            id: basketId,
            name: basketId,
            description: '',
            iconURL: '',
          };
          setBasketDetails(placeholderDetails);
      } finally {
        setLoading(false);
      }
    };

    fetchBasketData();
  }, [basketId, managers.permissionsManager]);

  const handleExport = () => {
    if (!itemsInBasket) return;
    try {
      const dataStr = JSON.stringify(itemsInBasket, null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      onDownloadFile(blob, `basket_${basketId}_contents.json`);
    } catch (err: any) {
      console.error('Failed to export data:', err);
      console.error('[BasketAccess] Export failed:', err);
      toast.error("Couldn't export data");
    }
  };

  // TODO: Implement revoke logic using managers.permissionsManager
  const handleRevokeAll = () => {
    // Example: Use a confirmation dialog
    if (window.confirm('Revoke all access to this basket? You cannot undo this.')) {
      console.warn('Revoke All Access functionality not implemented yet.');
      // try {
      //   await managers.permissionsManager.revokeBasketAccess({ basketId }); // Adjust method name and params
      //   toast.success('All access revoked.');
      //   // Optionally navigate away or update UI
      // } catch (err: any) { 
      //   toast.error(`Failed to revoke access: ${err.message}`);
      // }
    }
  };

  if (loading && !basketDetails) {
    return <AccessPageSkeleton label={t('access_loading_basket')} />;
  }

  // if (error) {
  //   return <Typography color="error" sx={{ p: 2 }}>{error}</Typography>;
  // }

  if (!basketDetails) {
    return <Typography sx={{ p: 2 }}>Basket not found.</Typography>;
  }

  const { id, name, description, documentationURL, iconURL } = basketDetails;

  return (
    <Grid container spacing={3} direction='column' sx={{ p: 2 }}> {/* Added padding */}
      <Grid item>
        <PageHeader
          // history={history} // history might not be needed if PageHeader handles back navigation internally
          history={history}
          title={name}
          subheading={
            <Box>
              <Typography variant='caption' color='textSecondary' display='block'>
                {`Items in basket: ${itemsInBasket.length}`}
              </Typography>
              <Typography variant='caption' color='textSecondary' sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', wordBreak: 'break-all', mt: -0.5 }}>
                Basket ID: <Box component='span' sx={{ ml: 0.5, fontFamily: theme => theme.fonts.mono }}>{id}</Box>
                <CopyButton value={id} label={t('a11y_access_copy_basket_id')} sx={{ ml: 0.5 }} />
              </Typography>
            </Box>
          }
          icon={iconURL || deterministicImage(basketId)}
          buttonTitle='Export contents'
          buttonIcon={<DownloadOutlineIcon aria-hidden />}
          onClick={handleExport}
        />
      </Grid>

      {description && (
        <Grid item>
          <Typography variant='h5' component='h2' sx={{ mb: 1 }}>
            Basket description
          </Typography>
          <Typography variant='body2' color='textSecondary' sx={{ maxWidth: '68ch' }}>
            {description}
          </Typography>
        </Grid>
      )}

      {documentationURL && (
        <Grid item>
          <Typography variant='h5' component='h2' sx={{ mb: 1 }}>
            Learn more
          </Typography>
          <Typography variant='body2' color='textSecondary'>
            Learn how to use the items in this basket:
          </Typography>
          <Link href={documentationURL} target='_blank' rel='noopener noreferrer' variant='body2' sx={{ display: 'block', mt: 1, overflowWrap: 'anywhere' }}>{documentationURL}</Link>
        </Grid>
      )}

      <Grid item>
        <Paper component='section' aria-labelledby='basket-apps-heading' elevation={3} sx={{ p: 3, borderRadius: 2 }}>
          <Typography id='basket-apps-heading' variant='h4' component='h2' sx={{ mb: 1.5 }}>
            Apps with access
          </Typography>
          <BasketAccessList
            basket={id}
            itemsDisplayed='apps'
            canRevoke
            showEmptyList
          />
        </Paper>
      </Grid>

      <Grid item alignSelf='center'>
        <Button color='error' onClick={handleRevokeAll}>
          Revoke all access
        </Button>
      </Grid>

    </Grid>
  );
};

export default BasketAccess;
