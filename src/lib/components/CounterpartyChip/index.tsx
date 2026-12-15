import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Avatar, Box, Button, Chip, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { alpha } from '@mui/material/styles'
import { withRouter, RouteComponentProps } from 'react-router-dom'
import makeStyles from '@mui/styles/makeStyles'

import { useTheme } from '@mui/material/styles'
import style from './style'
import PlaceholderAvatar from '../PlaceholderAvatar'
import deterministicImage from '../../utils/deterministicImage'
import { WalletContext } from '../../WalletContext'
import { IdentityClient } from '@bsv/sdk'
import { Img } from '@bsv/uhrp-react'
import { CloseIcon } from '../icons'

const useStyles = makeStyles(style, {
  name: 'CounterpartyChip'
})

interface CounterpartyChipProps extends RouteComponentProps {
  counterparty: string
  clickable?: boolean
  size?: number
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
  expires?: string
  onCloseClick?: () => void
  canRevoke?: boolean
  label?: string
  /** show the label before the chip ("Verifier:"); off in lists where the row says what it is */
  showLabel?: boolean
}

const CounterpartyChip: React.FC<CounterpartyChipProps> = ({
  counterparty,
  history,
  clickable = false,
  size = 1.3,
  onClick,
  expires,
  onCloseClick = () => { },
  canRevoke = false,
  label = 'Counterparty',
  showLabel = true,
}) => {
  const theme = useTheme()
  const classes = useStyles()
  const { t } = useTranslation()
  const [identity, setIdentity] = useState({
    name: t('counterparty_chip_unknown'),
    badgeLabel: t('counterparty_chip_unknown'),
    abbreviatedKey: counterparty.substring(0, 10),
    badgeIconURL: 'https://bsvblockchain.org/favicon.ico',
    avatarURL: deterministicImage(counterparty)
  })
  const [resolvedCounterparty, setResolvedCounterparty] = useState(counterparty)

  const [avatarError, setAvatarError] = useState(false)
  const [badgeError, setBadgeError] = useState(false)

  const { managers, adminOriginator } = useContext(WalletContext)

  // Handle image loading errors
  const handleAvatarError = () => {
    setAvatarError(true)
  }

  const handleBadgeError = () => {
    setBadgeError(true)
  }

  useEffect(() => {
    // Function to load and potentially update identity for a specific counterparty
    const loadIdentity = async (counterpartyKey) => {
      let actualCounterpartyKey = counterpartyKey // Store the actual key
      
      // Initial load from local storage for a specific counterparty
      const cachedIdentity = window.localStorage.getItem(`identity_${counterpartyKey}`)
      if (cachedIdentity) {
        setIdentity(JSON.parse(cachedIdentity))
      }

      try {
        // Resolve the counterparty key for 'self' or 'anyone'
        if (counterpartyKey === 'self') {
          actualCounterpartyKey = (await managers.permissionsManager.getPublicKey({ identityKey: true }, adminOriginator)).publicKey
          setResolvedCounterparty(actualCounterpartyKey) // Update resolved counterparty
        } else if (counterpartyKey === 'anyone') {
          actualCounterpartyKey = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
          setResolvedCounterparty(actualCounterpartyKey) // Update resolved counterparty
        } else {
          setResolvedCounterparty(counterpartyKey) // Keep original for regular counterparties
        }

        // Fetch the latest identity info from the server
        const identityClient = new IdentityClient(managers.permissionsManager, undefined, adminOriginator)
        const results = await identityClient.resolveByIdentityKey({ identityKey: actualCounterpartyKey })
        if (results && results.length > 0) {
          setIdentity(results[0])
          // Update component state and cache in local storage
          window.localStorage.setItem(`identity_${actualCounterpartyKey}`, JSON.stringify(results[0]))
        }
      } catch (e) {
        console.error(e)
      }
    }

    // Execute the loading function with the initial counterparty
    loadIdentity(counterparty)
  }, [counterparty, managers.permissionsManager, adminOriginator])

  return (
    <>
      {/* One row: the label (or, in lists, just for screen readers), who (the chip), then when the
          permission ends and Revoke at the end. */}
      <Stack direction="row" alignItems="center" gap={1.5} useFlexGap sx={{ width: '100%', flexWrap: 'wrap', py: 0.25 }}>
        {showLabel
          ? <Typography variant="subtitle2" component="span">{label}:</Typography>
          : <Box component="span" sx={visuallyHidden}>{label}: </Box>}
        <Chip
          style={theme.templates?.chip ? { ...theme.templates.chip({ size }), height: 'auto' } : {
            height: `${size * 32}px`,
            minHeight: `${size * 32}px`,
            backgroundColor: 'transparent',
            borderRadius: '16px',
            padding: '8px',
            margin: '4px'
          }}
          // Only revocable chips take a delete action (Delete/Backspace key included).
          // Revoking is the pill beside the chip; the chip keeps Delete/Backspace for it, without its own ✕.
          onDelete={canRevoke ? onCloseClick : undefined}
          sx={{ '& .MuiTouchRipple-root': { display: clickable ? 'block' : 'none' }, '& .MuiChip-deleteIcon': { display: 'none' } }}
          icon={
            identity.avatarURL && !avatarError ? (
              <Avatar sx={{ width: '2.5em', height: '2.5em', bgcolor: 'transparent' }}>
                {/* Decorative: the name is the chip's text. */}
                <Img
                  src={identity.avatarURL}
                  alt=''
                  className={classes.table_picture}
                  onError={handleAvatarError}
                  loading="lazy"
                />
              </Avatar>
            ) : (
              <PlaceholderAvatar
                name={identity.name}
                sx={{ width: '2.5em', height: '2.5em' }}
              />
            )
          }
          label={
            <div style={theme.templates?.chipLabel || { display: 'flex', flexDirection: 'column' }}>
              <span style={theme.templates?.chipLabelTitle ? theme.templates.chipLabelTitle({ size }) : theme.typography.subtitle2}>
                {counterparty === 'self' ? t('counterparty_chip_self') : identity.name}
              </span>
              <span
                title={counterparty === 'self' ? undefined : resolvedCounterparty}
                style={{
                  ...(theme.templates?.chipLabelSubtitle || theme.typography.caption),
                  // Secondary ink instead of an opacity hack (1.4.3).
                  opacity: 1,
                  color: theme.palette.text.secondary
                }}
              >
                {counterparty === 'self' ? '' : (identity.abbreviatedKey || `${counterparty.substring(0, 10)}...`)}
              </span>
            </div>
          }
          // Only clickable chips act as buttons (2.1.1, 4.1.2).
          onClick={clickable ? e => {
            {
              if (typeof onClick === 'function') {
                onClick(e)
              } else {
                e.stopPropagation()
                // Use the resolved counterparty key instead of the original
                history.push({
                  pathname: `/dashboard/counterparty/${encodeURIComponent(resolvedCounterparty)}`
                })
              }
            }
          } : undefined}
        />
        <Box sx={{ flex: 1 }} />
        {expires && <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{expires}</Typography>}
        {canRevoke && onCloseClick && <Button size="small" color="error" onClick={onCloseClick} aria-label={t('a11y_chip_revoke', { name: identity.name })}
          sx={{ textTransform: 'none', borderRadius: 999, px: 1.75, py: 0.5, fontWeight: 600, flexShrink: 0,
            bgcolor: theme => alpha(theme.palette.error.main, 0.1), color: theme => theme.palette.mode === 'light' ? theme.palette.error.dark : theme.palette.error.main, '&:hover': { bgcolor: theme => alpha(theme.palette.error.main, 0.16) } }}>
          {t('cert_access_list_revoke')}
        </Button>}
      </Stack>
    </>
  )
}

export default withRouter(CounterpartyChip)
