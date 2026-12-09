import { useState, useEffect, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { specialProtocolName, specialProtocolNote } from '../permissions/protocolKinds'
import { Chip, Avatar, Stack, Typography, Divider, Box } from '@mui/material'
import { withRouter, RouteComponentProps } from 'react-router-dom'

import makeStyles from '@mui/styles/makeStyles'
import { useTheme } from '@mui/material/styles'
import { useRef } from 'react'
import style from './style'
import { deterministicImage } from '../../utils/deterministicImage'
import CounterpartyChip from '../CounterpartyChip/index'
import { WalletContext } from '../../WalletContext'
import { loadProtocolInfo } from '../../utils/registryInfo'
import { CloseIcon } from '../icons'

const useStyles = makeStyles(style as any, {
  name: 'ProtoChip'
})

interface ProtoChipProps extends RouteComponentProps {
  securityLevel: number
  protocolID: string
  counterparty?: string
  lastAccessed?: string
  originator?: string
  clickable?: boolean
  size?: number
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
  expires?: string
  onCloseClick?: () => void
  canRevoke?: boolean
  description?: string
  iconURL?: string
  backgroundColor?: string
}

const ProtoChip: React.FC<ProtoChipProps> = ({
  securityLevel,
  protocolID,
  counterparty,
  lastAccessed,
  originator,
  history,
  clickable = false,
  size = 1.3,
  onClick,
  expires,
  onCloseClick,
  canRevoke = true,
  // description,
  // iconURL,
  backgroundColor = 'transparent'
}) => {
  const theme = useTheme()
  const missingTrustedProtocolLoggedRef = useRef<Set<string>>(new Set())

  const navToProtocolDocumentation = (e: any) => {
    console.log('navToProtocolDocumentation', encodeURIComponent(securityLevel))
    if (clickable) {
      if (typeof onClick === 'function') {
        onClick(e)
      } else {
        e.stopPropagation()
        // Pass protocol data forward to prevent re-fetching
        history.push(`/dashboard/protocol/${encodeURIComponent(protocolID)}/${encodeURIComponent(securityLevel)}`, {
          protocolName,
          iconURL,
          description,
          documentationURL,
          previousAppDomain: originator
        })
      }
    }
  }

  // Validate protocolID before hooks
  if (typeof protocolID !== 'string') {
    console.error('ProtoChip: protocolID must be a string. Received:', protocolID)
    // Don't return null here to avoid conditional hook calls
  }

  const { t } = useTranslation()
  // Transaction labels and data masking read as what they do (protocolKinds.ts).
  const specialName = specialProtocolName(t, protocolID, securityLevel)
  const specialNote = specialProtocolNote(t, protocolID, securityLevel)
  const [protocolName, setProtocolName] = useState(protocolID)
  const [iconURL, setIconURL] = useState(deterministicImage(protocolID))
  const [description, setDescription] = useState(t('proto_chip_description_not_found'))
  const [imageError, setImageError] = useState(false)
  const [documentationURL, setDocumentationURL] = useState('https://docs.bsvblockchain.org')
  const { managers, settings, adminOriginator } = useContext(WalletContext)

  useEffect(() => {
    const apply = (info: { name?: string; iconURL?: string; description?: string; documentationURL?: string }) => {
      setProtocolName(info.name)
      setIconURL(info.iconURL)
      setDescription(info.description)
      setDocumentationURL(info.documentationURL)
    }
    const fetchAndCacheData = async () => {
      try {
        // The cached entry first, then the registry (the most trusted operator's answer).
        const trusted = await loadProtocolInfo({
          wallet: managers.permissionsManager,
          adminOriginator,
          trustedCertifiers: settings.trustSettings.trustedCertifiers,
          protocolID,
          securityLevel,
          onCached: apply
        })

        if (!trusted) {
          const key = `${securityLevel}:${protocolID}`
          if (!missingTrustedProtocolLoggedRef.current.has(key)) {
            missingTrustedProtocolLoggedRef.current.add(key)
            console.debug('ProtoChip: No trusted protocol found for protocolID:', protocolID, 'securityLevel:', securityLevel)
          }
          return
        }

        apply(trusted)
      } catch (error) {
        console.error(error)
      }
    }

    fetchAndCacheData()
  }, [protocolID, securityLevel, settings])

  useEffect(() => {
    if (typeof protocolID === 'string') {
      // Update state if props change
      setProtocolName(protocolID)
      setIconURL(iconURL || deterministicImage(protocolID))
    }
  }, [protocolID, iconURL])

  // Handle image loading events
  const handleImageLoad = () => {
    setImageError(false)
  }

  const handleImageError = () => {
    setImageError(true)
  }

  const securityLevelExplainer = (securityLevel: number) => {
    switch (securityLevel) {
      case 2:
        return t('proto_chip_scope_app_and_counterparty')
      case 1:
        return t('proto_chip_scope_app_only')
      case 0:
        return t('proto_chip_scope_general')
      default:
        return t('proto_chip_scope_unknown')
    }
  }

  // If protocolID is invalid, return null after hooks are defined
  if (typeof protocolID !== 'string') {
    return null
  }

  return (
    <Stack direction="column" spacing={1} alignItems="space-between">
      {/* Wraps instead of clipping so the description stays readable at 200%
          zoom and 320px width (1.4.4, 1.4.10). */}
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap sx={{
        minHeight: '3em',
        width: '100%',
        flexWrap: 'wrap'
      }}>
        <Typography variant="subtitle2" sx={{ flexShrink: 0 }}>{t('proto_chip_protocol')}:</Typography>
        <Chip
          style={theme.templates?.chip ? { ...theme.templates.chip({ size, backgroundColor }), height: 'auto' } : {
            height: `${size * 32}px`,
            minHeight: `${size * 32}px`,
            backgroundColor: backgroundColor || 'transparent',
            borderRadius: '16px',
            padding: '8px',
            margin: '4px',
            maxWidth: '300px'
          }}
          icon={
            <Avatar
              src={iconURL}
              alt=''
              sx={{
                width: '2.5em',
                height: '2.5em',
                flexShrink: 0
              }}
              onLoad={handleImageLoad}
              onError={handleImageError}
            />
          }
          label={
            <div style={{
              ...theme.templates?.chipLabel,
              display: 'flex', 
              flexDirection: 'column',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              maxWidth: '200px'
            }}>
              <span title={protocolID} style={{
                ...(theme.templates?.chipLabelTitle ? theme.templates.chipLabelTitle({ size }) : theme.typography.subtitle2),
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}>
                {specialName ?? protocolID}
              </span>
            </div>
          }
          // Only clickable chips act as buttons (2.1.1, 4.1.2).
          onClick={clickable ? navToProtocolDocumentation : undefined}
          onDelete={canRevoke ? onCloseClick : undefined}
          deleteIcon={canRevoke ? <CloseIcon titleAccess={t('a11y_chip_revoke', { name: protocolID })} /> : undefined}
        />
        <Box sx={{
          flex: 1,
          minWidth: 0,
          px: 1
        }}>
          <Typography
            variant="body2"
            sx={{ overflowWrap: 'anywhere' }}
          >
            {specialNote || description || t('proto_chip_description_not_found')}
          </Typography>
        </Box>
      </Stack>
      {(counterparty && securityLevel > 1) && <CounterpartyChip
        counterparty={counterparty}
      />}
      {expires &&
        <>
          <Divider />
          <Stack sx={{
            minHeight: '3em', width: '100%'
          }}>
            {expires}
          </Stack>
        </>}
      <Divider />
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" useFlexGap sx={{
        minHeight: '3em', width: '100%', flexWrap: 'wrap'
      }}>
        <Typography variant="subtitle2">{t('proto_chip_scope')}:</Typography>
        <Box px={3}>
          <Typography variant="body2">{securityLevelExplainer(securityLevel)}</Typography>
        </Box>
      </Stack>
    </Stack>
  )
}

export default withRouter(ProtoChip)
