import { personLabel } from '../../../components/sigil/identityDisplay'
import React, { useState, useEffect, useContext } from 'react'
import {
  Card,
  CardContent,
  Typography,
  Grid,
  Box,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Avatar,
  IconButton,
  Stack,
  Divider,
  Tooltip,
  Chip,
  ButtonBase,
  alpha
} from '@mui/material'
import { useTranslation } from 'react-i18next'

import { Img } from '@bsv/uhrp-react'
import CounterpartyChip from '../../../components/CounterpartyChip'
import BottomSheet from '../../../components/BottomSheet'
import { DEFAULT_APP_ICON } from '../../../constants/popularApps'
import { useHistory } from 'react-router-dom'
import { WalletContext } from '../../../WalletContext'
import { CertificateDefinitionData, CertificateFieldDescriptor, IdentityCertificate, RegistryClient } from '@bsv/sdk'
import { DocumentTextOutlineIcon, IdCardOutlineIcon, TimeOutlineIcon, TrashOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import SigilFace from '../../../components/sigil/SigilFace'
import CopyButton from '../../../components/CopyButton'
import { expiryState, formatExpiryDate } from './certificateStatus'

// Props for the CertificateCard component.
interface CertificateCardProps {
  certificate: IdentityCertificate
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
  clickable?: boolean
  /** Offers "Remove from this wallet" (relinquishCertificate: the certifier's record isn't changed). */
  canRevoke?: boolean
  onRevoke?: (certificate: IdentityCertificate) => void
  /** The certifier has spent the certificate's revocation outpoint (MyIdentity/certificateStatus.ts). */
  revoked?: boolean
}

// Props for the CertificateDetailsModal component.
interface CertificateDetailsModalProps {
  open: boolean
  onClose: (event?: React.SyntheticEvent | Event) => void
  fieldDetails: { [key: string]: CertificateFieldDescriptor }
  actualData: { [key: string]: any }
  certName?: string
  iconURL?: string
  description?: string
  type?: string
  serialNumber?: string
  certificateType?: string
}

// Responsible for displaying certificate information within the MyIdentity page
const CertificateCard: React.FC<CertificateCardProps> = ({
  certificate,
  onClick,
  clickable = true,
  canRevoke = false,
  onRevoke,
  revoked = false
}) => {
  const history = useHistory()
  const { t, i18n } = useTranslation()
  const [certName, setCertName] = useState<string>(t('a11y_identity_custom_certificate'))
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState<boolean>(false)
  const [iconURL, setIconURL] = useState<string>(DEFAULT_APP_ICON)
  const [iconFailed, setIconFailed] = useState(false)
  const [description, setDescription] = useState<string>('')
  const [fields, setFields] = useState<{ [key: string]: CertificateFieldDescriptor }>({})
  const { managers, settings, adminOriginator, activeProfile } = useContext(WalletContext)
  // The issuer, when it is one of your trusted certifiers.
  const issuer = settings?.trustSettings?.trustedCertifiers?.find((entry: any) => entry.identityKey === certificate.certifier) as { name?: string; iconUrl?: string } | undefined
  const fieldNames = Object.keys(certificate.fields || {}).map(key => fields[key]?.friendlyName || key)
  const [modalOpen, setModalOpen] = useState<boolean>(false)
  /** Removed from this wallet: the card goes at once. */
  const [isRemoved, setIsRemoved] = useState<boolean>(false)
  const [documentationURL, setDocumentationURL] = useState<string>('')

  const registrant = new RegistryClient(managers.walletManager, undefined, adminOriginator)

  // Handle modal actions
  const handleModalOpen = () => {
    setModalOpen(true)
  }
  const handleModalClose = (event?: React.SyntheticEvent | Event) => {
    if (event) {
      event.stopPropagation()
    }
    setModalOpen(false)
  }

  // "Remove from this wallet": relinquishes the certificate here only; the certifier can issue it again.
  const handleRelinquishCertificate = async () => {
    try {
      await managers.permissionsManager.relinquishCertificate({
        type: certificate.type,
        serialNumber: certificate.serialNumber,
        certifier: certificate.certifier
      }, adminOriginator)

      setIsRemoved(true)

      // Tell the page, which drops it from the list and its cache
      if (onRevoke) {
        onRevoke(certificate)
      }
    } catch (error) {
      console.error('Error removing certificate:', error)
    }
  }

  useEffect(() => {
    ;(async () => {
      try {
        const registryOperators: string[] = settings.trustSettings.trustedCertifiers.map(
          (x: any) => x.identityKey
        )
        const cacheKey = `certData_${certificate.type}_${registryOperators.join('_')}+${activeProfile.id}`
        const cachedData = window.localStorage.getItem(cacheKey)

        if (cachedData) {
          const cachedCert = JSON.parse(cachedData)
          setCertName(cachedCert.name)
          setIconURL(cachedCert.iconURL)
          setDescription(cachedCert.description)
          setFields(JSON.parse(cachedCert.fields))
        }
        const results = (await registrant.resolve('certificate', {
          type: certificate.type,
          registryOperators
        })) as CertificateDefinitionData[]

        if (results && results.length > 0) {
          // Compute the most trusted of the results
          let mostTrustedIndex = 0
          let maxTrustPoints = 0
          for (let i = 0; i < results.length; i++) {
            const resultTrustLevel =
              settings.trustSettings.trustedCertifiers.find(
                (x: any) => x.identityKey === results[i].registryOperator
              )?.trust || 0
            if (resultTrustLevel > maxTrustPoints) {
              mostTrustedIndex = i
              maxTrustPoints = resultTrustLevel
            }
          }
          const mostTrustedCert = results[mostTrustedIndex]
          setCertName(mostTrustedCert.name)
          setIconURL(mostTrustedCert.iconURL)
          setDocumentationURL(mostTrustedCert?.documentationURL)
          setDescription(mostTrustedCert.description)
          setFields(mostTrustedCert.fields)

          // Cache the fetched data
          window.localStorage.setItem(cacheKey, JSON.stringify(mostTrustedCert))
        } else {
          window.localStorage.removeItem(cacheKey)
        }
      } catch (error) {
        console.error('Failed to fetch certificate details:', error)
      }
    })()
  }, [certificate, settings, managers.walletManager])

  const handleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (clickable) {
      if (typeof onClick === 'function') {
        onClick(e as React.MouseEvent<HTMLDivElement>)
      } else {
        e.stopPropagation()
        history.push(`/dashboard/certificate/${encodeURIComponent(certificate.type)}`)
      }
    }
  }

  // Removed from this wallet: nothing left to show
  if (isRemoved) {
    return null
  }

  // An expiry date, when one of the usual fields carries one (certificateStatus.ts).
  const expiry = expiryState(certificate.decryptedFields as Record<string, unknown> | undefined)

  return (
    <Box
      sx={{
        cursor: clickable ? 'pointer' : 'default',
        transition: 'all 0.2s ease',
        p: 2.5,
        borderRadius: 4,
        backgroundColor: 'background.paper',
        position: 'relative',
        // Told apart from the canvas by fill; hover deepens the fill rather than lifting a shadow.
        '&:hover': clickable ? {
          backgroundColor: (theme) => theme.tokens.surfaceRaisedPressed,
        } : {},
        '&:hover .cert-actions, &:focus-within .cert-actions': {
          opacity: 1,
        },
        '@media (prefers-reduced-motion: reduce)': {
          transition: 'none',
          '&:hover': { transform: 'none' },
        },
        '@media (hover: none)': {
          '& .cert-actions': { opacity: 1 },
        },
      }}
      onClick={handleClick}
    >
      {/* Top row: icon + name + actions */}
      <Box sx={{ display: 'flex', alignItems: 'flex-start', mb: 1.5 }}>
        {/* The type's icon, or a clean certificate mark when there is none or it won't load. */}
        <Box aria-hidden="true" sx={{ width: 44, height: 44, mr: 1.5, flexShrink: 0, borderRadius: 2, overflow: 'hidden', display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary }}>
          {iconURL && iconURL !== DEFAULT_APP_ICON && !iconFailed
            ? <Img style={{ width: '100%', height: '100%', objectFit: 'contain' }} src={iconURL} alt="" onError={() => setIconFailed(true)} />
            : <IdCardOutlineIcon sx={{ fontSize: 24, color: 'text.secondary' }} />}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="subtitle1"
            component="h3"
            title={certName}
            sx={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {clickable ? (
              <ButtonBase
                onClick={(e) => handleClick(e)}
                sx={{
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  maxWidth: '100%',
                  minHeight: 24,
                  borderRadius: 1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  display: 'block',
                }}
              >
                {certName}
              </ButtonBase>
            ) : certName}
          </Typography>
          {description && (
            <Typography
              variant="caption"
              title={description}
              sx={{
                color: 'text.secondary',
                display: '-webkit-box',
                WebkitLineClamp: 1,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {description}
            </Typography>
          )}
        </Box>

        {/* Actions: view details + revoke */}
        <Box
          className="cert-actions"
          sx={{
            display: 'flex',
            gap: 0.5,
            ml: 1,
            opacity: 0,
            transition: 'opacity 0.15s',
            flexShrink: 0,
          }}
        >
          <Tooltip title={t('a11y_identity_view_details')}>
            <IconButton
              size="small"
              aria-label={t('a11y_identity_view_details_for', { name: certName })}
              onClick={(e) => {
                e.stopPropagation()
                handleModalOpen()
              }}
              sx={{
                color: 'text.secondary',
                p: 0.5,
                minWidth: 28,
                minHeight: 28,
                '&:hover': { color: 'info.main' },
              }}
            >
              <DocumentTextOutlineIcon aria-hidden sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
          {canRevoke && (
            <Tooltip title={t('idprof_cert_remove')}>
              <IconButton
                size="small"
                aria-label={t('idprof_cert_remove_named', { name: certName })}
                onClick={(e) => {
                  e.stopPropagation()
                  setConfirmRevokeOpen(true)
                }}
                sx={{
                  color: 'text.secondary',
                  p: 0.5,
                  minWidth: 28,
                  minHeight: 28,
                  '&:hover': {
                    color: 'error.main',
                    backgroundColor: (theme) => alpha(theme.palette.error.main, 0.08),
                  },
                }}
              >
                <TrashOutlineIcon aria-hidden sx={{ fontSize: 18 }} />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>

      {/* Who issued it, by name when it is a certifier you trust (else their identicon and identonym). */}
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1.25 }}>
        <SigilFace recipient={certificate.certifier} kind="identity" photo={issuer?.iconUrl || undefined} size={24} />
        <Typography variant="body2" color="text.secondary" noWrap title={certificate.certifier}>
          {t('identity_cert_issued_by', { name: personLabel(certificate.certifier, issuer?.name) })}
        </Typography>
      </Stack>

      {/* Revoked by its certifier (warning tone), and its expiry when a field gives one. */}
      {(revoked || expiry) && <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mb: 1.25 }}>
        {revoked && <CertStatus warning icon={<WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: theme => theme.tokens.warning }} />}>{t('idprof_cert_revoked')}</CertStatus>}
        {expiry?.kind === 'expired' && <CertStatus warning icon={<WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: theme => theme.tokens.warning }} />}>{t('idprof_cert_expired')}</CertStatus>}
        {expiry?.kind === 'expires' && <CertStatus icon={<TimeOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: 'text.secondary' }} />}>{t('idprof_cert_expires', { date: formatExpiryDate(expiry.date, i18n.language) })}</CertStatus>}
      </Stack>}

      {/* What it says about you, by field name (the values open in the details). */}
      {fieldNames.length > 0 && <Stack direction="row" flexWrap="wrap" gap={0.75}>
        {fieldNames.map(name => <Box key={name} component="span" sx={{ typography: 'caption', px: 1, py: 0.25, borderRadius: 999, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary }}>{name}</Box>)}
      </Stack>}

      <CertificateDetailsModal
        open={modalOpen}
        onClose={(event) => handleModalClose(event)}
        fieldDetails={fields}
        actualData={certificate.decryptedFields || {}}
        certName={certName}
        iconURL={iconURL}
        description={description}
        serialNumber={certificate.serialNumber}
        certificateType={certificate.type}
      />

      <Dialog
        open={confirmRevokeOpen}
        onClose={(e: React.SyntheticEvent) => { e?.stopPropagation?.(); setConfirmRevokeOpen(false) }}
        onClick={(e) => e.stopPropagation()}
        aria-labelledby={`revoke-cert-title-${certificate.serialNumber}`}
        aria-describedby={`revoke-cert-body-${certificate.serialNumber}`}
        PaperProps={{ role: 'alertdialog' }}
      >
        <DialogTitle id={`revoke-cert-title-${certificate.serialNumber}`}>
          {t('idprof_cert_remove_confirm_title', { name: certName })}
        </DialogTitle>
        <DialogContent>
          <Typography id={`revoke-cert-body-${certificate.serialNumber}`} variant="body2" color="text.secondary">
            {t('idprof_cert_remove_confirm_body')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRevokeOpen(false)} autoFocus>
            {t('trust_entity_cancel')}
          </Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => {
              setConfirmRevokeOpen(false)
              handleRelinquishCertificate()
            }}
          >
            {t('idprof_cert_remove')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

/** A status note on the card: a warning tint with primary ink (WCAG 1.4.3), or a quiet fill. */
const CertStatus: React.FC<{ warning?: boolean; icon: React.ReactNode; children: React.ReactNode }> = ({ warning = false, icon, children }) => (
  <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.25, borderRadius: 999, typography: 'caption', fontWeight: warning ? 600 : 400,
    color: warning ? 'text.primary' : 'text.secondary',
    bgcolor: theme => warning ? `color-mix(in srgb, ${theme.tokens.warning} 14%, transparent)` : theme.tokens.fillTertiary }}>
    {icon}{children}
  </Box>
)

const CertificateDetailsModal: React.FC<CertificateDetailsModalProps> = ({
  open,
  onClose,
  fieldDetails,
  actualData,
  certName,
  iconURL,
  description,
  serialNumber,
  certificateType
}) => {
  const { t } = useTranslation()
  // Merge the field details with the actual data
  const mergedFields: Record<string, any> = {}

  if (Object.keys(fieldDetails || {}).length > 0) {
    Object.entries(fieldDetails || {}).forEach(([key, fieldDetail]) => {
      if (typeof fieldDetail === 'object') {
        mergedFields[key] = {
          friendlyName: fieldDetail.friendlyName || key,
          description: fieldDetail.description || '',
          type: fieldDetail.type || 'text',
          fieldIcon: fieldDetail.fieldIcon || '',
          value: actualData && key in actualData ? actualData[key] : t('a11y_identity_no_data')
        }
      }
    })
  } else if (Object.keys(actualData || {}).length > 0) {
    Object.keys(actualData || {}).forEach(key => {
      mergedFields[key] = {
        friendlyName: key,
        description: '',
        type: 'text',
        fieldIcon: '',
        value: actualData[key]
      }
    })
  }

const MetaRow: React.FC<{
  label: React.ReactNode
  value?: React.ReactNode
  dividerBelow?: boolean
}> = ({ label, value, dividerBelow = false }) => {
  if (!value && value !== 0) return null
  return (
    <>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr auto',
          alignItems: 'center',
          columnGap: 1,
          my: 0.5
        }}
      >
        <Typography variant="subtitle2" sx={{ whiteSpace: 'nowrap' }}>
          {label}
        </Typography>
        <Box />
        <Typography
          variant="body2"
          sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}
          title={typeof value === 'string' ? value : undefined}
        >
          {value}
        </Typography>
      </Box>
      {dividerBelow && <Divider sx={{ my: 2 }} />}
    </>
  )
}

const CopyableMetaRow: React.FC<{
  label: React.ReactNode
  value?: React.ReactNode
  dividerBelow?: boolean
}> = ({ label, value, dividerBelow = false }) => {
  if (!value && value !== 0) return null
  return (
    <>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr auto',
          alignItems: 'center',
          columnGap: 1,
          my: 0.5
        }}
      >
        <Typography variant="subtitle2" sx={{ whiteSpace: 'nowrap' }}>
          {label}
        </Typography>
        <Box />
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, justifyContent: 'flex-end' }}>
          <Typography
            variant="body2"
            sx={{ overflowWrap: 'anywhere', minWidth: 0, fontFamily: (theme) => theme.fonts.mono }}
            title={typeof value === 'string' ? value : undefined}
          >
            {value}
          </Typography>
          {/* the card underneath opens on click; keep the copy's click to itself */}
          <Box component="span" onClick={(e: React.MouseEvent) => e.stopPropagation()} sx={{ display: 'inline-flex' }}>
            <CopyButton value={String(value ?? '')} label={t('a11y_identity_copy_value', { label: typeof label === 'string' ? label.replace(/:$/, '') : '' })} sx={{ minWidth: 28, minHeight: 28 }} />
          </Box>
        </Box>
      </Box>
      {dividerBelow && <Divider sx={{ my: 2 }} />}
    </>
  )
}
  const CT = certificateType ?? actualData?.certType ?? actualData?.type ?? ''

  return (
    <BottomSheet
      open={open}
      onClose={() => onClose()}
      width="md"
      title={t('a11y_identity_certificate_details')}
      // The sheet portals out of the card; keep its clicks from reaching the card.
      DialogProps={{ onClick: (e: React.MouseEvent) => e.stopPropagation(), sx: { cursor: 'default' } }}
      actions={
        <Button
          variant="contained"
          onClick={(e) => {
            e.stopPropagation()
            onClose(e)
          }}
        >
          {t('sync_progress_close_button')}
        </Button>
      }
    >
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            columnGap: 2,
            mb: 2
          }}
        >
          {/* Left: Icon */}
          <Box sx={{ justifySelf: 'start' }}>
            {iconURL ? (
              <Avatar sx={{ width: 48, height: 48 }}>
                <Img style={{ width: '100%', height: '100%', objectFit: 'contain' }} src={iconURL} alt="" />
              </Avatar>
            ) : (
              <Avatar aria-hidden sx={{ width: 48, height: 48 }}>
                {(certName?.[0] ?? 'C').toUpperCase()}
              </Avatar>
            )}
          </Box>

          {/* Center: Name */}
          <Typography variant="h5" component="h3" sx={{ justifySelf: 'center', textAlign: 'center' }}>
            {certName || t('certificate_chip_certificate')}
          </Typography>

          {/* Right spacer: match avatar width so center is truly centered */}
          <Box sx={{ width: 48 }} />
        </Box>

        <Box sx={{ mt: 1 }}>
        {(() => {
          const rows = [
            { key: 'ct',     comp: 'copy' as const, label: t('a11y_identity_certificate_type_label'), value: CT },
            { key: 'serial', comp: 'copy' as const, label: t('a11y_identity_serial_number_label'),    value: serialNumber },
            { key: 'desc',   comp: 'plain' as const, label: t('a11y_identity_description_label'),     value: description },
          ].filter(r => r.value !== undefined && r.value !== null && r.value !== '')

          return rows.map((r, i) => {
            const dividerBelow = i < rows.length - 1
            return r.comp === 'copy' ? (
              <CopyableMetaRow key={r.key} label={r.label} value={r.value} dividerBelow={dividerBelow} />
            ) : (
              <MetaRow key={r.key} label={r.label} value={r.value} dividerBelow={dividerBelow} />
            )
          })
        })()}
      </Box>
        <Divider sx={{ my: 2 }} />
        {/* FIELDS */}
          <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            columnGap: 2,
            mb: 1
          }}
        >
          <Box sx={{ width: 48 }} />
          <Typography variant="h5" component="h3" sx={{ justifySelf: 'center', textAlign: 'center' }}>
            {t('certificate_chip_fields')}
          </Typography>
          <Box sx={{ width: 48 }} />
        </Box>

        {Object.keys(mergedFields).length === 0 ? (
          <Typography variant="body2" sx={{ p: 2, textAlign: 'center' }}>
            {t('a11y_identity_no_fields')}
          </Typography>
        ) : (
          <Stack spacing={2}>
            {Object.entries(mergedFields).map(([key, value], index) => (
              <Stack
                key={index}
                direction="row"
                spacing={2}
                alignItems="flex-start"
                sx={{ width: '100%' }}
              >
                {/* Field Icon */}
                {value.fieldIcon ? (
                  <Avatar aria-hidden sx={{ width: 36, height: 36 }}>
                    <Img
                      style={{ width: '75%', height: '75%', objectFit: 'contain' }}
                      src={value.fieldIcon}
                      alt=""
                    />
                  </Avatar>
                ) : (
                  <Avatar aria-hidden sx={{ width: 36, height: 36 }}>
                    {(value.friendlyName?.[0] ?? key?.[0] ?? 'F').toUpperCase()}
                  </Avatar>
                )}

                {/* Field content */}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack spacing={0.5}>
                    <Typography variant="subtitle2" component="h4" color="textSecondary">
                      {value.friendlyName}
                    </Typography>

                    {value.description && (
                      <Typography variant="body2" color="text.secondary">
                        {value.description}
                      </Typography>
                    )}

                    {/* Value (render as NON-clickable text) */}
                    {value.type === 'imageURL' ? (
                      <Img
                        style={{
                          width: '5em',
                          height: '5em',
                          objectFit: 'cover',
                          borderRadius: 8
                        }}
                        src={value.value}
                        alt={value.friendlyName}
                      />
                    ) : value.type === 'other' || typeof value.value === 'object' ? (
                      <Box
                        sx={{
                          mt: 1,
                          p: 2,
                          bgcolor: (theme) => theme.tokens.fillTertiary,
                          borderRadius: 2
                        }}
                      >
                        <Typography variant="body2" sx={{ fontFamily: (theme) => theme.fonts.mono }}>
                          {typeof value.value === 'object'
                            ? JSON.stringify(value.value, null, 2)
                            : String(value.value)}
                        </Typography>
                      </Box>
                    ) : (
                      <Stack direction="row" spacing={1} alignItems="baseline">
                        <Typography variant="body2">{t('a11y_identity_value_label')}</Typography>
                        <Typography variant="subtitle1" component="span" sx={{ wordBreak: 'break-word' }}>
                          {String(value.value)}
                        </Typography>
                      </Stack>
                    )}
                  </Stack>
                </Box>
              </Stack>
            ))}
          </Stack>
        )}
    </BottomSheet>
  )
}

export default CertificateCard
