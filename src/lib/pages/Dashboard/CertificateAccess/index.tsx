import React, { useContext, useEffect, useState } from 'react';
import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material';
import { ArrowBackIcon, DocumentTextOutlineIcon, IdCardOutlineIcon, OpenOutlineIcon } from '../../../components/icons';
import { openUrl } from '../../../utils/openUrl';

import { useHistory, useParams } from 'react-router-dom';
import { toast } from '../../../utils/toast'
import { useTranslation } from 'react-i18next';
import { DEFAULT_APP_ICON } from '../../../constants/popularApps';
import CertificateHolders from './CertificateHolders';
import { EmptyState } from '../../../components/art/EmptyState';
import { NoMatchArt } from '../../../components/art/NoMatchArt';
import { WalletContext } from '../../../WalletContext';
import { Img } from '@bsv/uhrp-react'; // Use uhrp-react from new dependencies
import {RegistryClient} from '@bsv/sdk'
import CopyButton from '../../../components/CopyButton';
import AccessPageSkeleton from '../AccessPageSkeleton';
import { useBackCommand } from '../useBackCommand';
// Placeholder type for certificate definition - adjust based on actual SDK response
interface CertificateDefinition {
  name: string;
  iconURL?: string;
  description: string;
  documentationURL?: string;
  fields: Record<string, FieldDefinition>;
  /** no one you trust has registered this type, or its details couldn't be read */
  unregistered?: boolean;
  // Add other relevant properties from CertMap resolveCertificateByType
}

interface FieldDefinition {
  fieldIcon?: string;
  friendlyName: string;
  description: string;
  // Add other relevant properties
}

/**
 * Displays details about a specific certificate type and lists issued certificates.
 */
const CertificateAccess: React.FC = () => {
  const history = useHistory();
  useBackCommand(history);
  const { t } = useTranslation();
  const { certType: encodedCertType } = useParams<{ certType: string }>();
  const certType = safeDecode(encodedCertType);

  const { managers, settings, adminOriginator } = useContext(WalletContext);

  const [certDefinition, setCertDefinition] = useState<CertificateDefinition | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [iconFailed, setIconFailed] = useState(false);

  useEffect(() => {
    const fetchCertDefinition = async () => {
      if (!certType) { setCertDefinition(null); setLoading(false); return; }
      if (!managers.walletManager) return; // Or relevant manager
      const registryOperators: string[] = settings.trustSettings.trustedCertifiers.map((x: any) => x.identityKey)
      setLoading(true);
      setError(null);
      try {
        const registrant = new RegistryClient(managers.walletManager, undefined, adminOriginator)
        const results = await registrant.resolve('certificate', {
          type: certType,
          registryOperators
        })

        if (results.length === 0) {
          // Not registered by anyone you trust: say so, rather than invent a description.
          setCertDefinition({ name: readableType(certType) || t('a11y_identity_custom_certificate'), description: '', fields: {}, unregistered: true });
          return;
        }

        let mostTrustedIndex = 0
        let maxTrustedPoints = 0
        for(let i = 0; i < results.length; i++){
          const resultTrustLevel = settings.trustSettings.trustedCertifiers.find(x => x.identityKey === results[i].registryOperator)?.trust || 0
          if(resultTrustLevel > maxTrustedPoints){
            mostTrustedIndex = i
            maxTrustedPoints = resultTrustLevel
          }
        }
        const trusted = results[mostTrustedIndex]

        const placeholderDef: CertificateDefinition = {
          name: trusted.name,
          iconURL: trusted.iconURL,
          description: trusted.description,
          documentationURL: trusted.documentationURL,
          fields: (trusted as any).fields || {}
        }
        setCertDefinition(placeholderDef);

      } catch (err: any) {
        console.error('Failed to fetch certificate definition:', err);
        setError(`Couldn't load certificate definition: ${err.message}`);
        // toast.error(`Failed to load certificate definition: ${err.message}`);
        setCertDefinition({ name: readableType(certType) || t('a11y_identity_custom_certificate'), description: '', fields: {}, unregistered: true });
      } finally {
        setLoading(false);
      }
    };

    fetchCertDefinition();
  }, [certType, managers.walletManager]); // TODO: Re-evaluate dependency on trusted entities

  if (loading && !certDefinition) {
    return <AccessPageSkeleton label={t('access_loading_certificate')} />;
  }

  // if (error) {
  //   return <Typography color="error" sx={{ p: 2 }}>{error}</Typography>;
  // }

  if (!certDefinition) {
    return (
      <Box sx={{ maxWidth: 880 }}>
        <Button onClick={() => history.goBack()} startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={{ ml: -1, mb: 2, color: 'text.secondary' }}>{t('access_back')}</Button>
        <Paper elevation={0} sx={{ borderRadius: 4 }}>
          <EmptyState art={<NoMatchArt />} headingComponent="h1" title={t('trustx_cert_not_found_title')} body={t('trustx_cert_not_found_body')} />
        </Paper>
      </Box>
    );
  }

  const { name, iconURL, description, documentationURL, fields, unregistered } = certDefinition;
  const fieldList = Object.entries(fields || {})

  return (
    <Box sx={{ maxWidth: 880 }}>
      <Button onClick={() => history.goBack()} startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={{ ml: -1, mb: 2, color: 'text.secondary' }}>{t('access_back')}</Button>

      {/* The type: its icon, name, what it is, and its ID for reference. */}
      <Stack direction="row" gap={2.5} alignItems="center" sx={{ mb: 2 }}>
        <Box aria-hidden="true" sx={{ width: 64, height: 64, borderRadius: 3, overflow: 'hidden', display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary, flexShrink: 0 }}>
          {iconURL && iconURL !== DEFAULT_APP_ICON && !iconFailed
            ? <Img style={{ width: '100%', height: '100%', objectFit: 'contain' }} src={iconURL} alt="" onError={() => setIconFailed(true)} />
            : <IdCardOutlineIcon sx={{ fontSize: 30, color: 'text.secondary' }} />}
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h1" sx={{ overflowWrap: 'anywhere' }}>{name}</Typography>
          <Stack direction="row" alignItems="center" gap={0.25} sx={{ mt: 0.5 }}>
            <Typography variant="caption" color="text.secondary" title={certType} sx={{ fontFamily: theme => theme.fonts.mono }}>{t('access_cert_type_id', { id: certType.length > 24 ? `${certType.slice(0, 12)}…${certType.slice(-8)}` : certType })}</Typography>
            <CopyButton value={certType} label={t('a11y_access_copy_cert_type')} />
          </Stack>
        </Box>
      </Stack>

      {unregistered
        ? <Alert severity="info" sx={{ mb: 3 }}>{t('access_cert_unregistered')}</Alert>
        : description && <Typography variant="body1" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch', textWrap: 'pretty' }}>{description}</Typography>}
      {documentationURL && <Button endIcon={<OpenOutlineIcon sx={{ fontSize: 16 }} />} onClick={() => void openUrl(documentationURL)} sx={{ mb: 3, borderRadius: 999, px: 2, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}>{t('access_cert_learn_more')}</Button>}

      {/* What a certificate of this type says about you. */}
      {fieldList.length > 0 && <>
        <Typography id="certificate-fields-heading" variant="h5" component="h2" sx={{ mt: 1, mb: 1.5 }}>{t('access_cert_fields_title')}</Typography>
        <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden' }}>
          <Box component="ul" aria-labelledby="certificate-fields-heading" sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {fieldList.map(([key, value], index) => (
              <Stack component="li" key={key} direction="row" gap={2} alignItems="flex-start" sx={{ px: 3, py: 2, position: 'relative', ...(index > 0 ? { '&::before': { content: '""', position: 'absolute', top: 0, left: 24, right: 0, height: '1px', bgcolor: 'divider' } } : {}) }}>
                <Box aria-hidden="true" sx={{ width: 36, height: 36, borderRadius: 2, overflow: 'hidden', display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary, flexShrink: 0 }}>
                  {value.fieldIcon ? <Img style={{ width: '70%', height: '70%', objectFit: 'contain' }} src={value.fieldIcon} alt="" /> : <DocumentTextOutlineIcon sx={{ fontSize: 18, color: 'text.secondary' }} />}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle2" component="h3">{value.friendlyName || key}</Typography>
                  {value.description && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{value.description}</Typography>}
                </Box>
              </Stack>
            ))}
          </Box>
        </Paper>
      </>}

      {/* Which apps can see a certificate of this type, and taking that back. */}
      <CertificateHolders certType={certType} fields={fields} />
    </Box>
  );
};

/** The type from the address, or '' when the address is malformed. */
function safeDecode(value: string | undefined): string {
  try { return decodeURIComponent(value || '').trim() } catch { return '' }
}

/** A type ID that is base64 of readable text ("QnJpeGl0IElkZW50aXR5" → "Brixit Identity"), else ''. */
function readableType(type: string): string {
  try { const text = atob(type); return /^[\x20-\x7e]{3,60}$/.test(text) ? text : '' } catch { return '' }
}

export default CertificateAccess;

