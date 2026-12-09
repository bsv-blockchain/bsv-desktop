import React, { useState, useEffect, useContext } from 'react';
import SessionAccessList from '../../../components/SessionAccessList';
import { Typography, Grid, Tab, Tabs, Box } from '@mui/material';
import { useHistory, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from '../../../utils/toast'

import { DEFAULT_APP_ICON } from '../../../constants/popularApps';
import PageHeader from '../../../components/PageHeader'; // Assuming this component exists and is TSX
// import ProtocolPermissionList from '../../../components/ProtocolPermissionList'; // Needs migration/creation
// import SpendingAuthorizationList from '../../../components/SpendingAuthorizationList'; // Needs migration/creation
// import BasketAccessList from '../../../components/BasketAccessList'; // Needs migration/creation
// import CertificateAccessList from '../../../components/CertificateAccessList'; // Needs migration/creation
import { WalletContext } from '../../../WalletContext';
import BasketAccessList from '../../../components/BasketAccessList';
import SpendingAuthorizationList from '../../../components/SpendingAuthorizationList';
import CertificateAccessList from '../../../components/CertificateAccessList';
import ProtocolPermissionList from '../../../components/ProtocolPermissionList';
import { OpenOutlineIcon } from '../../../components/icons'
import CopyButton from '../../../components/CopyButton';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
import LoadFailed from '../LoadFailed';
import AutoPaySiteControl from '../../../components/autoPay/AutoPaySiteControl';

// Placeholder type for App Data - adjust based on actual SDK response
interface AppData {
  name: string;
  iconURL?: string;
  domain: string;
  // Add other relevant properties
}

/**
 * Displays and manages access permissions for a specific app.
 */
const AppAccess: React.FC = () => {
  const { originator: encodedOriginator } = useParams<{ originator: string }>();
  const originator = decodeURIComponent(encodedOriginator);
  const history = useHistory();
  useBackCommand(history);
  const { t } = useTranslation();
  const { managers } = useContext(WalletContext);

  // State for tab management
  const [tabValue, setTabValue] = useState<string>(
    // @ts-ignore - history might have custom property
    history.appAccessTab ? history.appAccessTab : '0'
  );

  // State for app data
  const [appData, setAppData] = useState<AppData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  /** bumped by Try again, to run the load once more */
  const [attempt, setAttempt] = useState(0);

  // Handle tab change
  const handleTabChange = (event: React.SyntheticEvent, newValue: string) => {
    setTabValue(newValue);
    // @ts-ignore - history might have custom property
    history.appAccessTab = newValue;
  };

  // Launch app in new tab
  const handleLaunchApp = () => {
    if (!appData) return;
    const url = appData.domain.startsWith('http') ? appData.domain : `https://${appData.domain}`;
    window.open(url, '_blank');
  };

  useEffect(() => {
    const fetchAppData = async () => {
      if (!managers.permissionsManager) return; // Or relevant manager

      setLoading(true);
      setError(null);
      try {
        console.warn('App data fetching logic needs implementation using WalletContext/SDK.');
        // Placeholder logic:
        const domain = originator;
        const url = domain.startsWith('http') ? domain : `https://${domain}`;

        const placeholderAppData: AppData = {
          name: domain.includes('.') ? domain.split('.')[0].charAt(0).toUpperCase() + domain.split('.')[0].slice(1) : domain,
          iconURL: DEFAULT_APP_ICON,
          domain: domain
        };
        setAppData(placeholderAppData);

      } catch (err: any) {
        console.error('Failed to fetch app data:', err);
        setError(t('i18nfix_app_data_load_error', { message: err?.message ?? String(err) }));
        console.error('[AppAccess] Load failed:', err);
        toast.error(t('access_app_load_failed'));
        // Set default data on error
        setAppData({
          name: t('i18nfix_unknown_app'),
          iconURL: DEFAULT_APP_ICON,
          domain: originator
        });
      } finally {
        setLoading(false);
      }
    };

    fetchAppData();

    // Cleanup
    return () => {
      // @ts-ignore - history might have custom property
      history.appAccessTab = undefined;
    };
  }, [originator, managers.permissionsManager, history, attempt, t]);

  // Only the first load draws skeletons; a reload keeps the page in place.
  if (loading && !appData) {
    return <AccessPageSkeleton label={t('access_loading_app')} />;
  }

  if (error) {
    return <LoadFailed headingComponent='h1' title={t('access_app_load_failed')} body={error} onRetry={() => setAttempt(n => n + 1)} />;
  }

  if (!appData) {
    return <Typography sx={{ p: 2 }}>{t('i18nfix_app_not_found', { origin: originator })}</Typography>;
  }

  const url = appData.domain.startsWith('http') ? appData.domain : `https://${appData.domain}`;

  return (
    <Box>
      <Grid container spacing={3} direction='column' sx={{ p: 2 }}>
        <Grid item>
          <PageHeader
            history={history}
            title={appData.name}
            subheading={
              <Box>
                <Typography variant='caption' color='textSecondary' sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', wordBreak: 'break-all', fontFamily: theme => theme.fonts.mono }}>
                  {url}
                  <CopyButton value={url} label={t('a11y_access_copy_url')} sx={{ ml: 0.5 }} />
                </Typography>
              </Box>
            }
            icon={appData.iconURL || DEFAULT_APP_ICON}
            buttonTitle={t('apps_menu_open')}
            buttonIcon={<OpenOutlineIcon aria-hidden />}
            onClick={handleLaunchApp}
          />
        </Grid>
        <Grid item>
          <Typography variant='body2' color='textSecondary' sx={{ maxWidth: '68ch' }}>
            {t('i18nfix_app_access_intro')}
          </Typography>
        </Grid>
        {/* Approvals that hold until the wallet locks, with nothing saved (shown only when there are some). */}
        <SessionAccessList originator={appData.domain} />
      </Grid>

      <Tabs
        value={tabValue}
        onChange={handleTabChange}
        indicatorColor='primary'
        textColor='primary'
        variant='scrollable'
        scrollButtons='auto'
        allowScrollButtonsMobile
        aria-label={t('a11y_access_app_tabs_label', { name: appData.name })}
        sx={{ mb: 2 }}
      >
        <Tab label={t('i18nfix_tab_protocols')} value='0' id='app-access-tab-0' aria-controls='app-access-tabpanel-0' />
        <Tab label={t('i18nfix_tab_spending')} value='1' id='app-access-tab-1' aria-controls='app-access-tabpanel-1' />
        <Tab label={t('i18nfix_tab_baskets')} value='2' id='app-access-tab-2' aria-controls='app-access-tabpanel-2' />
        <Tab label={t('identity_section_title_certificates')} value='3' id='app-access-tab-3' aria-controls='app-access-tabpanel-3' />
      </Tabs>

      {tabValue === '0' && (
        <Box sx={{ p: { xs: 1, sm: 4 } }} role='tabpanel' id='app-access-tabpanel-0' aria-labelledby='app-access-tab-0'>
          <ProtocolPermissionList
            app={url}
            clickable
            canRevoke={true}
            showEmptyList
          />
        </Box>
      )}

      {tabValue === '1' && (
        <Box sx={{ p: { xs: 1, sm: 4 } }} role='tabpanel' id='app-access-tabpanel-1' aria-labelledby='app-access-tab-1'>
          {/* Pay automatically: this app's own auto-pay choice, above its monthly limit. */}
          <AutoPaySiteControl originator={appData.domain} />
          <SpendingAuthorizationList
            app={appData.domain}
          />
        </Box>
      )}

      {tabValue === '2' && (
        <Box sx={{ p: { xs: 1, sm: 4 } }} role='tabpanel' id='app-access-tabpanel-2' aria-labelledby='app-access-tab-2'>
          <BasketAccessList
            app={appData.domain}
            itemsDisplayed='baskets'
            showEmptyList
            canRevoke
          />
        </Box>
      )
      }

      {
        tabValue === '3' && (
          <Box sx={{ p: 2 }} role='tabpanel' id='app-access-tabpanel-3' aria-labelledby='app-access-tab-3'>
            <CertificateAccessList
              app={appData.domain}
              type='certificates'
              itemsDisplayed='certificates'
              showEmptyList
              canRevoke={true}
              limit={1}
              displayCount={true}
              counterparty={appData.domain}
              listHeaderTitle={t('identity_section_title_certificates')}
              onEmptyList={() => { }}
            />
          </Box>
        )
      }
    </Box >
  );
};

export default AppAccess;
