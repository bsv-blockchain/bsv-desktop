import React, { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Typography,
  Box,
  Tabs,
  Tab,
  Grid,
} from '@mui/material';
import { pillTabs } from '../../../components/pillTabs';

import { useHistory, useParams } from 'react-router-dom';
import { deterministicImage } from '../../../utils/deterministicImage';
import { toast } from '../../../utils/toast'
import PageHeader from '../../../components/PageHeader'; // Assuming this component exists and is TSX
import CounterpartyChip from '../../../components/CounterpartyChip'; // Assuming this component exists and is TSX
// import ProtocolPermissionList from '../../../components/ProtocolPermissionList'; // Needs migration/creation
// import CertificateAccessList from '../../../components/CertificateAccessList'; // Needs migration/creation
import { WalletContext } from '../../../WalletContext';
import { DEFAULT_APP_ICON } from '../../../constants/popularApps';
import ProtocolPermissionList from '../../../components/ProtocolPermissionList';
import { EmptyState } from '../../../components/art/EmptyState';
import { EndorsementsArt } from '../../../components/art/EndorsementsArt';
import { DisplayableIdentity, IdentityClient } from '@bsv/sdk';
import CopyButton from '../../../components/CopyButton';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
import LoadFailed from '../LoadFailed';

// Props for TabPanel component
interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

const TabPanel: React.FC<TabPanelProps> = (props) => {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`counterparty-tabpanel-${index}`}
      aria-labelledby={`counterparty-tab-${index}`}
      {...other}
    >
      {value === index && (
        <Box sx={{ p: { xs: 1, sm: 3 } }}>
          {children}
        </Box>
      )}
    </div>
  );
}

// Props for SimpleTabs component
interface SimpleTabsProps {
  counterparty: string;
  trustEndorsements: DisplayableIdentity[];
}

const SimpleTabs: React.FC<SimpleTabsProps> = ({ counterparty, trustEndorsements }) => {
  const { t } = useTranslation();
  const [value, setValue] = useState(0);

  const handleChange = (event: React.SyntheticEvent, newValue: number) => {
    setValue(newValue);
  };

  return (
    <Box>
      {/* The app's pill tabs, only as wide as they need; they scroll sideways when the window is narrow. */}
      <Tabs value={value} onChange={handleChange} aria-label={t('a11y_access_counterparty_tabs_label')} variant="scrollable" scrollButtons={false}
        sx={theme => ({ ...pillTabs(theme), mb: 1, width: 'fit-content', maxWidth: '100%' })}>
        <Tab label={t('counterparty_tab_trust_endorsements')} id="counterparty-tab-0" aria-controls="counterparty-tabpanel-0" />
        <Tab label={t('counterparty_tab_protocol_access')} id="counterparty-tab-1" aria-controls="counterparty-tabpanel-1" />
        <Tab label={t('counterparty_tab_certificates_revealed')} id="counterparty-tab-2" aria-controls="counterparty-tabpanel-2" />
      </Tabs>
      <TabPanel value={value} index={0}>
        {/* Said only over endorsements; with none, the empty state says it. */}
        {trustEndorsements.length > 0 && <Typography variant="body2" color="textSecondary" sx={{ mb: 2, maxWidth: '68ch' }}>
          {t('counterparty_trust_endorsements_description')}
        </Typography>}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {trustEndorsements.length > 0 ? (
            trustEndorsements.map((endorsement, index) => (
              <CounterpartyChip
                counterparty={endorsement.identityKey}
                key={index}
                clickable
              />
            ))
          ) : (
            <Box sx={{ width: '100%' }}>
              <EmptyState compact art={<EndorsementsArt />} title={t('counterparty_no_trust_endorsements')} headingComponent="h2" />
            </Box>
          )}
        </Box>
      </TabPanel>
      <TabPanel value={value} index={1}>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 2, maxWidth: '68ch' }}>
          {t('counterparty_protocol_access_description')}
        </Typography>
        <ProtocolPermissionList counterparty={counterparty} itemsDisplayed='protocols' showEmptyList canRevoke />
      </TabPanel>
      <TabPanel value={value} index={2}>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 2, maxWidth: '68ch' }}>
          {t('counterparty_certificates_revealed_description')}
        </Typography>
        {/* --- CertificateAccessList Placeholder --- */}
        <Box sx={{ p: 2, bgcolor: theme => theme.tokens.fillTertiary, borderRadius: 3, textAlign: 'center' }}>
          <Typography variant="body2" color="textSecondary">{t('counterparty_certificate_access_list_placeholder')}</Typography>
          {/* <CertificateAccessList counterparty={counterparty} itemsDisplayed='apps' canRevoke /> */}
        </Box>
        {/* --- End Placeholder --- */}
      </TabPanel>
    </Box>
  );
}

/**
 * Displays details about a specific counterparty, including identity, trust, and permissions.
 */
const CounterpartyAccess: React.FC = () => {
  const { t } = useTranslation();
  const { counterparty } = useParams<{ counterparty: string }>();
  const history = useHistory();
  useBackCommand(history);
  const { managers, adminOriginator } = useContext(WalletContext);

  const [identity, setIdentity] = useState<DisplayableIdentity | null>(null);
  const [trustEndorsements, setTrustEndorsements] = useState<DisplayableIdentity[]>([]);
  /** bumped by Try again, to run the loads once more */
  const [attempt, setAttempt] = useState(0);
  const [loadingIdentity, setLoadingIdentity] = useState<boolean>(true);
  const [loadingTrust, setLoadingTrust] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const identityClient = new IdentityClient(managers.permissionsManager, undefined, adminOriginator)

  // Fetch Identity
  useEffect(() => {
    const fetchIdentity = async () => {
      if (!managers.permissionsManager) return;

      setLoadingIdentity(true);
      setError(null);
      try {
        const results = await identityClient.resolveByIdentityKey({
          identityKey: counterparty,
        })

        setTrustEndorsements(results)

        const identity = results[0]

        if (!identity) {
          setIdentity({
            name: `${t('counterparty_label')} ${counterparty.substring(0, 6)}...`,
            avatarURL: DEFAULT_APP_ICON, // Use a default avatar
            abbreviatedKey: counterparty,
            identityKey: counterparty,
            badgeIconURL: DEFAULT_APP_ICON,
            badgeLabel: 'Counterparty',
            badgeClickURL: '',
          });
        } else {
          setIdentity(identity);
        }

      } catch (err: any) {
        console.error('Failed to fetch counterparty identity:', err);
        setError(prev => prev ? `${prev}; Couldn't load identity: ${err.message}` : `Couldn't load identity: ${err.message}`);
        console.error('[CounterpartyAccess] Identity failed:', err);
        toast.error("Couldn't load identity");
        setIdentity({
          name: t('counterparty_unknown'),
          avatarURL: DEFAULT_APP_ICON,
          abbreviatedKey: counterparty,
          identityKey: counterparty,
          badgeIconURL: DEFAULT_APP_ICON,
          badgeLabel: 'Counterparty',
          badgeClickURL: '',
        }); // Set default on error
      } finally {
        setLoadingIdentity(false);
      }
    };

    fetchIdentity();
    // The read needs the permissions manager, which can arrive after the wallet manager: run it again then.
  }, [counterparty, managers.walletManager, managers.permissionsManager, adminOriginator, attempt]);

  // Fetch Trust Endorsements
  useEffect(() => {
    const fetchTrust = async () => {
      // TODO: Replace Signia discoverByIdentityKey with WalletContext/SDK equivalent
      // This might involve managers.trustManager or lookupManager.
      identityClient.resolveByIdentityKey({ identityKey: counterparty })
      if (!managers.walletManager) return; // Or relevant manager

      setLoadingTrust(true);
      // Don't reset global error here, identity might have failed
      try {
        console.warn('Trust endorsement fetching logic needs implementation using WalletContext/SDK.');
        // Placeholder logic:
        const placeholderTrust: DisplayableIdentity[] = []; // Assume empty for now
        setTrustEndorsements(placeholderTrust);

      } catch (err: any) {
        console.error('Failed to fetch trust endorsements:', err);
        setError(prev => prev ? `${prev}; Couldn't load trust endorsements: ${err.message}` : `Couldn't load trust endorsements: ${err.message}`);
        console.error('[CounterpartyAccess] Endorsements failed:', err);
        toast.error("Couldn't load endorsements");
      } finally {
        setLoadingTrust(false);
      }
    };

    fetchTrust();
  }, [counterparty, managers.walletManager, attempt]); // TODO: Re-evaluate dependency on trusted entities

  const isLoading = loadingIdentity || loadingTrust;

  // Only the first load draws skeletons; Try again keeps the page in place.
  if (isLoading && !identity) {
    return <AccessPageSkeleton label={t('access_loading_counterparty')} />;
  }

  return (
    <Grid container spacing={3} direction="column" sx={{ p: 2 }}>
      <Grid item>
        <PageHeader
          history={history}
          title={identity?.name || t('counterparty_unknown')}
          subheading={
            <Box>
              <Typography variant="caption" color="textSecondary" sx={{ display: 'flex', alignItems: 'center' }}>
                {t('counterparty_public_key')}: <Typography variant="caption" sx={{ ml: 0.5, wordBreak: 'break-all', fontFamily: theme => theme.fonts.mono }}>{counterparty}</Typography>
                <CopyButton value={counterparty} label={t('a11y_access_copy_public_key')} sx={{ ml: 0.5 }} />
              </Typography>
            </Box>
          }
          icon={identity?.avatarURL || deterministicImage(counterparty)}
          showButton={false}
          buttonTitle="" // Added dummy prop
          onClick={() => { }} // Added dummy prop
        />
      </Grid>
      <Grid item>
        {error ? (
          <LoadFailed title={t('access_counterparty_load_failed')} body={error} onRetry={() => setAttempt(n => n + 1)} />
        ) : (
          <SimpleTabs counterparty={counterparty} trustEndorsements={trustEndorsements} />
        )}
      </Grid>
    </Grid>
  );
};

export default CounterpartyAccess;

