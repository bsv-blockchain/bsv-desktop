// src/components/CertificateChip/index.tsx
import React, { useEffect, useContext, useState, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Chip,
  Box,
  Typography,
  IconButton,
  Tooltip,
  Link as MuiLink,
  Stack,
  Avatar,
  Divider,
  Button,
  ButtonBase
} from '@mui/material'
import { withRouter, RouteComponentProps } from 'react-router-dom'

import CounterpartyChip from '../CounterpartyChip'
import { Base64String, CertificateFieldDescriptor } from '@bsv/sdk'
import { loadCertificateInfo } from '../../utils/registryInfo'
import { WalletContext } from '../../WalletContext'
import { deterministicImage } from '../../utils/deterministicImage'
import AppLogo from '../AppLogo'
import { OpenOutlineIcon } from '../icons'
interface CertificateChipProps extends RouteComponentProps {
  certType: Base64String
  expiry?: number // epoch seconds
  certVerifier: string
  canRevoke?: boolean
  onRevokeClick?: () => void
  clickable?: boolean
  size?: number
  backgroundColor?: string
  onClick?: (event?: React.MouseEvent<HTMLDivElement>) => void
  alldetails?: boolean
}

/* ---------- helpers ---------- */
function isoFromEpochSeconds(secs?: number): string | undefined {
  if (!secs && secs !== 0) return undefined
  return new Date(secs * 1000).toISOString()
}
function relativeFromEpochSeconds(secs?: number): string | undefined {
  if (!secs && secs !== 0) return undefined
  const diff = secs * 1000 - Date.now()
  const abs = Math.abs(diff)
  const days = Math.floor(abs / 86_400_000)
  const hours = Math.floor((abs % 86_400_000) / 3_600_000)
  const label = `${days}d ${hours}h`
  return diff >= 0 ? `in ${label}` : `${label} ago`
}
function iconSrcFrom(iconURL?: string): string | undefined {
  if (!iconURL) return undefined
  if (/^https?:\/\//i.test(iconURL)) return iconURL
  return deterministicImage?.(iconURL)
}

/* ---------- styles ---------- */
// minHeight + wrap so rows reflow at 200% zoom / 320px width (1.4.4, 1.4.10).
const ROW_SX = { minHeight: '3em', width: '100%', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 0.5 } as const

const CertificateChip: React.FC<CertificateChipProps> = ({
  certType,
  expiry,
  certVerifier,
  canRevoke = false,
  onRevokeClick,
  clickable = true,
  size = 1.0,
  backgroundColor = 'transparent',
  onClick,
  history
}) => {
  const { managers, settings, activeProfile, adminOriginator } = useContext(WalletContext)
  const { t } = useTranslation()

  // Definition-driven state
  const [certname, setCertName] = useState<string>(t('certificate_chip_unknown_cert'))
  const [resolvedCertType, setResolvedCertType] = useState<string>(certType || '')
  const [documentationURL, setDocumentationURL] = useState<string>('')
  const [description, setDescription] = useState<string>('')
  const [iconURL, setIconURL] = useState<string>('')
  const [fields, setFields] = useState<{ [key: string]: CertificateFieldDescriptor }>({})
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const rel = relativeFromEpochSeconds(expiry)
  const abs = isoFromEpochSeconds(expiry)

  // Resolve certificate definition
  useEffect(() => {
    setIsLoading(true)
    ;(async () => {
      try {
        if (!managers?.walletManager) return
        // The cached definition if there is one, else the registry (the most trusted operator's answer).
        const c = await loadCertificateInfo({
          wallet: managers.walletManager,
          adminOriginator,
          trustedCertifiers: settings.trustSettings.trustedCertifiers,
          certType,
          profileId: activeProfile.id
        })

        if (c) {
          setCertName(c?.name || '')
          setIconURL(c?.iconURL || '')
          setResolvedCertType(c?.type || certType || '')
          setDocumentationURL(c?.documentationURL || '')
          setDescription(c?.description || '')
          setFields((c?.fields as any) || {})
        } else {
          setResolvedCertType(certType || '')
        }
      } catch (err) {
        console.error('Failed to fetch certificate details:', err)
        setResolvedCertType(certType || '')
      }
      finally
      {
        setIsLoading(false)
      }
    })()
  }, [managers?.walletManager, settings?.trustSettings?.trustedCertifiers, certType, activeProfile])

  // certFields derived from fields (keys)
  const certFieldKeys = useMemo(() => Object.keys(fields || {}), [fields])

  // Pretty label chips from descriptors
  const definitionFieldChips = useMemo(() => {
    if (!certFieldKeys.length) return null
    return certFieldKeys.map((k) => {
      const f = fields[k]
      const label = f?.friendlyName ? `${f.friendlyName}${f?.type ? ` (${f.type})` : ''}` : (f?.type ? `${k} (${f.type})` : k)
      return <Chip key={`def-field-${k}`} size="small" label={label} />
    })
  }, [fields, certFieldKeys])
  const onVerifierClick = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation()
    history.push(`/dashboard/counterparty/${encodeURIComponent(certVerifier)}`)
  }, [history, certVerifier])
  /* ---------- click navigation ---------- */
  const handleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!clickable) return
    if (typeof onClick === 'function') {
      onClick(e as React.MouseEvent<HTMLDivElement>)
      return
    }
    e.stopPropagation()
    const typeForRoute = resolvedCertType || certType || ''
    history.push(`/dashboard/certificate/${encodeURIComponent(typeForRoute)}`)
  }
  if(isLoading)
  {
    return <Box p={3} display="flex" justifyContent="center" alignItems="center" role="status" aria-label={t('counterparty_loading')}><AppLogo rotate size={50} /></Box>
  }
  // The card stays mouse-clickable, but its keyboard/AT entry point is the
  // title button below: a role="button" card can't hold the docs link, revoke
  // and verifier controls inside it (2.1.1, 4.1.2).
  return (
    <Stack
      spacing={1}
      onClick={clickable ? handleClick : undefined}
      sx={(theme) => ({
        width: '100%',
        p: 1.5,
        borderRadius: 3,
        bgcolor: backgroundColor !== 'transparent' ? backgroundColor : theme.tokens.surfaceSunken,
        cursor: clickable ? 'pointer' : 'default'
      })}
    >
      {/* Header: left (icon+name), right (docs+revoke) */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ ...ROW_SX, height: 'auto' }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Avatar
            src={iconSrcFrom(iconURL)}
            alt=''
            aria-hidden
            sx={(theme) => ({
              width: 36, height: 36, typography: 'subtitle2',
              bgcolor: iconURL ? 'transparent' : theme.tokens.fill,
              color: iconURL ? undefined : theme.palette.text.primary,
              boxShadow: 1
            })}
          >
            {!iconURL && (certname?.[0]?.toUpperCase() || 'C')}
          </Avatar>

          {clickable ? (
            <ButtonBase
              onClick={(e) => handleClick(e)}
              sx={{ borderRadius: 1, px: 0.5, minHeight: 24, textAlign: 'left', '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'info.main', outlineOffset: 2 } }}
            >
              <Typography component="span" variant="subtitle1" sx={{ mr: 0.5 }}>
                {certname || t('certificate_chip_certificate')}
              </Typography>
            </ButtonBase>
          ) : (
            <Typography component="span" variant="subtitle1" sx={{ mr: 0.5 }}>
              {certname || t('certificate_chip_certificate')}
            </Typography>
          )}
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center">
          {!!documentationURL && (
            <Tooltip title={t('certificate_chip_open_documentation')}>
              <IconButton
                component={MuiLink}
                href={documentationURL}
                target="_blank"
                rel="noreferrer"
                size="small"
                aria-label={t('certificate_chip_open_documentation')}
                onClick={(e) => e.stopPropagation()} // prevent bubbling to card click
              >
                <OpenOutlineIcon fontSize="inherit" />
              </IconButton>
            </Tooltip>
          )}

          {canRevoke && (
            <Button
              variant="text"
              color="error"
              size="small"
              onClick={(e) => { e.stopPropagation(); onRevokeClick?.() }}
              sx={{ textTransform: 'none', px: 0.75, py: 0, minWidth: 0, minHeight: 24 }}
              aria-label={t('a11y_chip_revoke', { name: certname || t('certificate_chip_certificate') })}
            >
              {t('certificate_chip_revoke')}
            </Button>
          )}
        </Stack>
      </Stack>

      {!!description && (
        <>
          <Typography variant="body2" color="text.secondary">{description}</Typography>
          <Divider />
        </>
      )}

      {/* Expiry */}
      {expiry !== undefined && (
        <>
          <Stack direction="row" spacing={1} sx={ROW_SX}>
            <Typography variant="subtitle2">{t('certificate_chip_expires')}</Typography>
            <Box px={3}><Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{rel} {abs ? `(${abs})` : ''}</Typography></Box>
          </Stack>
          <Divider />
        </>
      )}

      {/* Definition fields (pretty labels from descriptors) */}
      {definitionFieldChips && (
        <>
          <Stack direction="row" spacing={1} sx={{ width: '100%', alignItems: 'flex-start', justifyContent: 'space-between' }}>
            <Typography variant="subtitle2" sx={{ py: 0.25 }}>{t('certificate_chip_definition_fields')}</Typography>
            <Box px={3} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, maxWidth: '70%' }}>{definitionFieldChips}</Box>
          </Stack>
          <Divider />
        </>
      )}

      {/* certFields derived from "fields" keys */}
      {certFieldKeys.length > 0 && (
        <>
          <Stack direction="row" spacing={1} sx={{ width: '100%', alignItems: 'flex-start', justifyContent: 'space-between' }}>
            <Typography variant="subtitle2" sx={{ py: 0.25 }}>{t('certificate_chip_fields')}</Typography>
            <Box px={3} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, maxWidth: '70%' }}>
              {certFieldKeys.map((k) => (<Chip key={`field-${k}`} size="small" label={k} />))}
            </Box>
          </Stack>
          <Divider />
        </>
      )}

      {/* certType */}
      <Stack direction="row" spacing={1} sx={ROW_SX}>
        <Typography variant="subtitle2">{t('certificate_chip_cert_type')}</Typography>
        <Box px={3}><Typography variant="body2" sx={{ fontFamily: theme => theme.fonts.mono, wordBreak: 'break-all' }}>{resolvedCertType}</Typography></Box>
      </Stack>

      {/* Verifier derived from registrant */}
      {certVerifier && (
  <>
    <Divider />
    <Stack direction="row" spacing={1} sx={{ ...ROW_SX, height: 'auto' }}>
      <Typography variant="subtitle2" sx={{ mt: 0.5 }}>
        {t('certificate_chip_verifier')}
      </Typography>
      {/* The chip itself is the (single) button; no nested role="button" wrapper. */}
      <Box
        px={3}
        sx={{ display: 'inline-flex', alignItems: 'center' }}
      >
        <CounterpartyChip
          counterparty={certVerifier}
          label={t('certificate_chip_verifier')}
          clickable
          onClick={onVerifierClick}
          size={0.85 * size}
        />
      </Box>
    </Stack>
  </>
)}
    </Stack>
  )
}

export default withRouter(CertificateChip)
