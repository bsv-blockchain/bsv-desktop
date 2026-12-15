import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Chip, Badge, Avatar, Tooltip, Stack, Typography, Divider } from '@mui/material'

import { withRouter, RouteComponentProps } from 'react-router-dom'
import makeStyles from '@mui/styles/makeStyles'
import style from './style'
import { generateDefaultIcon } from '../../constants/popularApps'
import { useTheme } from '@mui/material/styles'

import { WalletContext } from '../../WalletContext'
import { loadBasketInfo } from '../../utils/registryInfo'
import { Img } from '@bsv/uhrp-react'
import { BasketOutlineIcon, CloseIcon } from '../icons'

const useStyles = makeStyles(style as any, {
  name: 'BasketChip'
})

interface BasketChipProps extends RouteComponentProps {
  basketId: string
  lastAccessed?: string
  domain?: string
  clickable?: boolean
  size?: number
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
  expires?: string
  onCloseClick?: () => void
  canRevoke?: boolean
}

const BasketChip: React.FC<BasketChipProps> = ({
  basketId,
  lastAccessed,
  domain,
  history,
  clickable = false,
  size = 1.3,
  onClick,
  expires,
  onCloseClick = () => { },
  canRevoke = false
}) => {
  const {
    managers,
    settings,
    adminOriginator,
  } = useContext(WalletContext)

  const { t } = useTranslation()
  if (typeof basketId !== 'string') {
    throw new Error('BasketChip was initialized without a valid basketId')
  }
  const classes = useStyles()
  const theme = useTheme()


  const [basketName, setBasketName] = useState(basketId)
  const [iconURL, setIconURL] = useState(generateDefaultIcon(basketId))
  const [description, setDescription] = useState(t('basket_chip_description_not_found'))
  const [documentationURL, setDocumentationURL] = useState('https://docs.bsvblockchain.org')

  useEffect(() => {
    const apply = (info: { name?: string; iconURL?: string; description?: string; documentationURL?: string }) => {
      setBasketName(info.name)
      setIconURL(info.iconURL)
      setDescription(info.description)
      setDocumentationURL(info.documentationURL)
    }
    const fetchAndCacheData = async () => {
      try {
        // The cached entry first, then the registry (the most trusted operator's answer).
        const basket = await loadBasketInfo({
          wallet: managers.permissionsManager,
          adminOriginator,
          trustedCertifiers: settings.trustSettings.trustedCertifiers,
          basketID: basketId,
          onCached: apply
        })
        if (basket) apply(basket)
      } catch (error) {
        console.error(error)
      }
    }

    fetchAndCacheData()
  }, [basketId, settings])

  return (
    <Stack direction="column" spacing={1} alignItems="flex-start">
      <Stack direction="row" alignItems="center" spacing={1} justifyContent="flex-start" sx={{
        minHeight: '3em', width: '100%', flexWrap: 'wrap',
        gap: '0.75rem' // Add a more reasonable gap between the label and chip
      }}>
        <Typography variant="subtitle2">{t('basket_chip_label')}:</Typography>
        <Chip
          style={theme.templates?.chip ? { ...theme.templates.chip({ size }), height: 'auto' } : {
            height: `${size * 32}px`,
            minHeight: `${size * 32}px`,
            backgroundColor: 'transparent',
            borderRadius: '16px',
            padding: '8px',
            margin: '4px'
          }}
          // Only revocable chips take a delete action, so the Delete/Backspace
          // key can't revoke a grant the UI doesn't offer to revoke.
          onDelete={canRevoke ? onCloseClick : undefined}
          deleteIcon={canRevoke ? <CloseIcon titleAccess={t('a11y_chip_revoke', { name: basketName })} /> : undefined}
          sx={{ '& .MuiTouchRipple-root': { display: clickable ? 'block' : 'none' } }}
          label={
            <div style={theme.templates?.chipLabel || { display: 'flex', flexDirection: 'column' }}>
              <span style={theme.templates?.chipLabelTitle ? theme.templates.chipLabelTitle({ size }) : theme.typography.subtitle2}>
                {basketName}
              </span>
              <span style={{
                ...(theme.templates?.chipLabelSubtitle || theme.typography.caption),
                // Secondary ink instead of an opacity hack keeps AA contrast (1.4.3).
                opacity: 1,
                color: theme.palette.text.secondary
              }}>
                {basketId}
              </span>
            </div>
          }
          icon={
            <Badge
              overlap='circular'
              anchorOrigin={{
                vertical: 'bottom',
                horizontal: 'right'
              }}
              badgeContent={
                <Tooltip
                  arrow
                  title={t('basket_chip_badge_tooltip')}
                  onClick={e => {
                    e.stopPropagation()
                    window.open(
                      'https://bsv-blockchain.github.io/ts-sdk/reference/wallet/',
                      '_blank'
                    )
                  }}
                >
                  <Avatar
                    aria-hidden
                    sx={{
                      backgroundColor: 'background.paper',
                      color: theme.tokens.permissionBasket,
                      width: 20,
                      height: 20,
                      borderRadius: '10px',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      marginRight: '0.25em',
                      marginBottom: '0.3em'
                    }}
                  >
                    <BasketOutlineIcon style={{ width: 16, height: 16 }} />
                  </Avatar>
                </Tooltip>
              }
            >
              <Avatar
                variant='square'
                sx={{
                  width: '2.2em',
                  height: '2.2em',
                  borderRadius: '4px',
                  backgroundColor: theme.tokens.fill
                }}
              >
                <Img
                  src={iconURL}
                  alt=''
                  style={{ width: '75%', height: '75%' }}
                  className={classes.table_picture}
                />
              </Avatar>
            </Badge>
          }
          onClick={clickable ? (e: React.MouseEvent<HTMLDivElement>) => {
            {
              if (typeof onClick === 'function') {
                onClick(e)
              } else {
                e.stopPropagation()
                history.push({
                  pathname: `/dashboard/basket/${encodeURIComponent(basketId)}`,
                  state: {
                    id: basketId,
                    name: basketName,
                    description,
                    iconURL,
                    documentationURL,
                  }
                })
              }
            }
          } : undefined}
        />
      </Stack>
      {expires &&
        <>
          <Divider />
          <Stack sx={{
            minHeight: '3em', width: '100%'
          }}>
            {t('basket_chip_expires')}: {expires}
          </Stack>
        </>}
    </Stack>
  )
}

export default withRouter(BasketChip)
