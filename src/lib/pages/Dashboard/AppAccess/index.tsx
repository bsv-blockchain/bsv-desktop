import React, { useState, useEffect, useContext } from 'react';
import { Typography, Grid, Stack, Tab, Tabs, Box } from '@mui/material';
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
import AppTile from '../../../components/AppTile';
import { pillTabs } from '../../../components/pillTabs';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
import LoadFailed from '../LoadFailed';
import { isTrialTransferHost } from '../../../../../integrations/color-ttn/bridge';
import AutoPaySiteControl from '../../../components/autoPay/AutoPaySiteControl';
import AppAccessManage from './AppAccessManage';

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
  const { managers, recentApps } = useContext(WalletContext);
  // What the wallet remembers of the app from using it: its name and icon.
  const known = recentApps.find(app => app.domain === originator)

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
      {/* The header (back, the app's tile, name and address, Open app), a line on what this page is, then the tabs. */}
      <Stack spacing={2} sx={{ mb: 3 }}>
          <PageHeader
            history={history}
            title={known?.name || appData.name}
            subheading={
              <Box>
                <Typography variant='caption' color='textSecondary' sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', wordBreak: 'break-all', fontFamily: theme => theme.fonts.mono }}>
                  {url}
                  <CopyButton value={url} label={t('a11y_access_copy_url')} sx={{ ml: 0.5 }} />
                </Typography>
              </Box>
            }
            icon={appData.iconURL || DEFAULT_APP_ICON}
            // The app's own tile: its saved icon, else the site's favicon, else a lettered tile (as everywhere else).
            iconNode={<Box aria-hidden="true"><AppTile name={known?.name || appData.name} icon={known?.iconImageUrl} domain={appData.domain} size={72} /></Box>}
            buttonTitle={t('apps_menu_open')}
            buttonIcon={<OpenOutlineIcon aria-hidden />}
            onClick={handleLaunchApp}
          />
          <Typography variant='body2' color='textSecondary' sx={{ maxWidth: '68ch' }}>
            {t('i18nfix_app_access_intro')}
          </Typography>
      </Stack>

      {/* The app's pill tabs, as elsewhere in the app; they scroll sideways when the window is narrow. */}
      <Tabs
        value={tabValue}
        onChange={handleTabChange}
        variant='scrollable'
        scrollButtons={false}
        aria-label={t('a11y_access_app_tabs_label', { name: appData.name })}
        sx={theme => ({ ...pillTabs(theme), mb: 2, width: 'fit-content', maxWidth: '100%' })}
      >
        <Tab label={t('i18nfix_tab_protocols')} value='0' id='app-access-tab-0' aria-controls='app-access-tabpanel-0' />
        <Tab label={t('i18nfix_tab_spending')} value='1' id='app-access-tab-1' aria-controls='app-access-tabpanel-1' />
        <Tab label={t('i18nfix_tab_baskets')} value='2' id='app-access-tab-2' aria-controls='app-access-tabpanel-2' />
        <Tab label={t('identity_section_title_certificates')} value='3' id='app-access-tab-3' aria-controls='app-access-tabpanel-3' />
      </Tabs>

      {tabValue === '0' && (
        <Box role='tabpanel' id='app-access-tabpanel-0' aria-labelledby='app-access-tab-0'>
          <ProtocolPermissionList
            app={url}
            clickable
            canRevoke={true}
            showEmptyList
          />
        </Box>
      )}

      {tabValue === '1' && (
        <Box role='tabpanel' id='app-access-tabpanel-1' aria-labelledby='app-access-tab-1'>
          {/* Pay automatically: this app's own auto-pay choice, above its monthly limit. */}
          {/* Pay automatically and the monthly limit, on one card with a hairline between (each draws its
              own card elsewhere; here their surfaces give way to this one). */}
          <Box sx={{ bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden',
            '& > section': { bgcolor: 'transparent', borderRadius: 0, mb: 0 } }}>
            {isTrialTransferHost(appData.domain)
              ? <Typography sx={{ p: 2 }}>Auto-pay is off for this TTN trial. Every token transfer needs your approval.</Typography>
              : <AutoPaySiteControl originator={appData.domain} />}
            <Box sx={{ borderTop: theme => `1px solid ${theme.tokens.hairline}`, p: { xs: 2, sm: 2.5 },
              '& section': { bgcolor: 'transparent', borderRadius: 0, p: 0 } }}>
              <SpendingAuthorizationList
                app={appData.domain}
              />
            </Box>
          </Box>
        </Box>
      )}

      {tabValue === '2' && (
        <Box role='tabpanel' id='app-access-tabpanel-2' aria-labelledby='app-access-tab-2'>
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
          <Box role='tabpanel' id='app-access-tabpanel-3' aria-labelledby='app-access-tab-3'>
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

      {/* approvals saved only on this computer, and Disconnect */}
      <AppAccessManage domain={appData.domain} name={known?.name || appData.name} />
    </Box >
  );
};

export default AppAccess;
