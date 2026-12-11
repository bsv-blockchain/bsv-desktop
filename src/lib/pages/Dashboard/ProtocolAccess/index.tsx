import React, { useState, useEffect, useContext } from 'react';
import { specialProtocolName, specialProtocolNote } from '../../../components/permissions/protocolKinds';
import { Typography, Grid, Link as MuiLink, // Renamed to avoid conflict
  Paper, Box, Stack } from '@mui/material';

import { useHistory, useParams } from 'react-router-dom';
import { toast } from '../../../utils/toast'
import { useTranslation } from 'react-i18next';
import { OpenOutlineIcon } from '../../../components/icons';
import PageHeader from '../../../components/PageHeader'; // Assuming this component exists and is TSX
// import ProtocolPermissionList from '../../../components/ProtocolPermissionList'; // Needs migration/creation
import { WalletContext } from '../../../WalletContext';
import { DEFAULT_APP_ICON } from '../../../constants/popularApps';
import { deterministicImage } from '../../../utils/deterministicImage';
import ProtocolPermissionList from '../../../components/ProtocolPermissionList';
import { RegistryClient, SecurityLevel } from '@bsv/sdk';
import CopyButton from '../../../components/CopyButton';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
// Placeholder type for protocol details - adjust based on actual SDK response
interface ProtocolDetails {
  protocolName: string;
  iconURL?: string;
  securityLevel: number;
  protocolID: string;
  // counterparty?: string; // Counterparty might be specific to a permission, not the protocol itself
  description: string;
  documentationURL?: string;
}

// Interface for location state passed from navigation
interface LocationState {
  protocolName?: string;
  iconURL?: string;
  description?: string;
  documentationURL?: string;
}

/**
 * Display the access information for a particular protocol.
 */
const ProtocolAccess: React.FC = () => {
  const { protocolId: encodedProtocolId, securityLevel: encodedSecurityLevel } = useParams<{ protocolId: string, securityLevel: string }>();
  const protocolId = decodeURIComponent(encodedProtocolId);
  const securityLevel = Number(decodeURIComponent(encodedSecurityLevel));
  const history = useHistory<LocationState>();
  useBackCommand(history);
  const { t } = useTranslation();
  const { managers, settings, adminOriginator } = useContext(WalletContext);

  // Get passed data from navigation state
  const locationState = history.location.state;

  // Initialize state with passed data if available
  const [protocolDetails, setProtocolDetails] = useState<ProtocolDetails | null>(
    locationState ? {
      // Only what was passed: the raw id as the name, and no made-up description or link.
      protocolName: locationState.protocolName || protocolId,
      iconURL: locationState.iconURL || DEFAULT_APP_ICON,
      securityLevel,
      protocolID: protocolId,
      description: locationState.description || '',
      documentationURL: locationState.documentationURL
    } : null
  );
  const [loading, setLoading] = useState<boolean>(!locationState); // Don't show loading if we have data
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {

    // Only fetch data if we don't already have it from navigation state
    if (protocolDetails && locationState) {
      console.log('Using passed protocol data, skipping fetch');
      return;
    }

    const fetchProtocolDetails = async () => {
      if (!managers.walletManager) return; // Or relevant manager

      setLoading(true);
      setError(null);
      try {
        const registrant = new RegistryClient(managers.walletManager, undefined, adminOriginator)
        const certifiers = settings.trustSettings.trustedCertifiers.map(x => x.identityKey)
        const results = await registrant.resolve('protocol', {
          protocolID: [securityLevel as SecurityLevel, protocolId],
          registryOperators: certifiers
        })

        let mostTrustedIndex = 0
        let maxTrustPoints = 0
        for (let i = 0; i < results.length; i++) {
          const resultTrustLevel = settings.trustSettings.trustedCertifiers.find(x => x.identityKey === results[i].registryOperator)?.trust || 0
          if (resultTrustLevel > maxTrustPoints) {
            mostTrustedIndex = i
            maxTrustPoints = resultTrustLevel
          }
        }
        // Not in the registry: the raw id as the name, and no description or link.
        const trusted = results[mostTrustedIndex]
        const placeholderDetails: ProtocolDetails = {
          protocolName: trusted?.name ? `Protocol: ${trusted.name}` : protocolId,
          iconURL: trusted?.iconURL,
          securityLevel,
          protocolID: protocolId,
          description: trusted?.description || '',
          documentationURL: trusted?.documentationURL,
        };
        setProtocolDetails(placeholderDetails);

      } catch (err: any) {
        console.error('Failed to fetch protocol details:', err);
        setError(`Couldn't load protocol details: ${err.message}`);
        // toast.error(`Failed to load protocol details: ${err.message}`);
        const placeholderDetails: ProtocolDetails = {
          protocolName: protocolId,
          iconURL: DEFAULT_APP_ICON,
          securityLevel,
          protocolID: protocolId,
          description: '',
        };
        setProtocolDetails(placeholderDetails);
      } finally {
        setLoading(false);
      }
    };

    fetchProtocolDetails();
  }, [protocolId, securityLevel, managers.walletManager]);

  if (loading && !protocolDetails) {
    return <AccessPageSkeleton label={t('access_loading_protocol')} />;
  }

  // if (error) {
  //   return <Typography color="error" sx={{ p: 2 }}>{error}</Typography>;
  // }

  if (!protocolDetails) {
    return <Typography sx={{ p: 2 }}>Protocol details not found for ID: {protocolId}</Typography>;
  }

  const { iconURL, protocolID, documentationURL } = protocolDetails;
  // Transaction labels and data masking read as what they do (protocolKinds.ts).
  const protocolName = specialProtocolName(t, protocolId, securityLevel) ?? protocolDetails.protocolName;
  const description = specialProtocolNote(t, protocolId, securityLevel) ?? protocolDetails.description;

  return (
    <Stack spacing={3}>
      <PageHeader
        history={history}
        title={protocolName}
        subheading={
          <Box>
            <Typography variant='caption' color='textSecondary' display='block'>
              {t('proto_page_level')}: <Typography variant='caption' component='span' fontWeight={600}>{securityLevel}</Typography>
            </Typography>
            <Typography variant='caption' color='textSecondary' sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
              {t('proto_page_id')}: <Typography variant='caption' component='span' sx={{ ml: 0.5, wordBreak: 'break-all', fontFamily: theme => theme.fonts.mono }}>{protocolID}</Typography>
              <CopyButton value={protocolID} label={t('a11y_access_copy_protocol_id')} sx={{ ml: 0.5 }} />
            </Typography>
          </Box>
        }
        icon={iconURL && iconURL !== DEFAULT_APP_ICON ? iconURL : deterministicImage(protocolID || protocolName)}
        showButton={false}
        buttonTitle=''
        onClick={() => { }}
      />

      {/* What it is and where to read more, as plain sections */}
      {(description || documentationURL) && <Box component='section' aria-labelledby='protocol-about-heading' sx={{ maxWidth: '68ch' }}>
        <Typography id='protocol-about-heading' variant='subtitle1' component='h2' sx={{ fontWeight: 600, mb: 0.5 }}>{t('proto_page_about')}</Typography>
        {description && <Typography variant='body2' color='textSecondary'>{description}</Typography>}
        {documentationURL && <MuiLink href={documentationURL} target='_blank' rel='noopener noreferrer' variant='body2' sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, mt: 1, overflowWrap: 'anywhere', fontWeight: 500 }}>
          {t('proto_page_learn_more')}<OpenOutlineIcon aria-hidden='true' sx={{ fontSize: 15 }} />
        </MuiLink>}
      </Box>}

      {/* The apps allowed to use it, each on its own card, with Revoke */}
      <Box component='section' aria-labelledby='protocol-apps-heading'>
        <Typography id='protocol-apps-heading' variant='subtitle1' component='h2' sx={{ fontWeight: 600, mb: 1 }}>{t('proto_page_apps')}</Typography>
        <ProtocolPermissionList
          protocol={protocolID}
          securityLevel={securityLevel}
          itemsDisplayed='apps'
          canRevoke
          showEmptyList
        />
      </Box>
    </Stack>
  );
};

export default ProtocolAccess;

