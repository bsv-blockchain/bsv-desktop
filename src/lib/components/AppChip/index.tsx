import { useTranslation } from 'react-i18next'
import { Chip, Badge, Tooltip, Avatar, Stack, Typography } from '@mui/material'
import { withRouter, RouteComponentProps } from 'react-router-dom'
import { useTheme, styled } from '@mui/material/styles'
import { Img } from '@bsv/uhrp-react'

import { useAppIdentity } from './useAppIdentity'
import PlaceholderAvatar from '../PlaceholderAvatar'
import { Box } from '@mui/material'
import { CloseIcon, HardwareChipOutlineIcon } from '../icons'
// Create styled components for elements that need specific styling
const ChipContainer = styled('div')(() => ({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
}))

const ExpiryText = styled('span')(({ theme }) => ({
  position: 'absolute',
  opacity: 0,
  transition: 'opacity 0.3s ease',
  bottom: '-20px',
  left: '50%',
  transform: 'translateX(-50%)',
  backgroundColor: theme.palette.background.paper,
  padding: '2px 6px',
  borderRadius: '4px',
  boxShadow: theme.shadows[1],
  ...theme.typography.caption,
  // Shown on hover and on keyboard focus (1.4.13, 2.1.1); the text is always in
  // the DOM for screen readers.
  [`${ChipContainer}:hover &, ${ChipContainer}:focus-within &`]: {
    opacity: 1
  },
  '@media (prefers-reduced-motion: reduce)': {
    transition: 'none'
  }
}))

interface AppChipProps extends RouteComponentProps {
  label: string
  showDomain?: boolean
  clickable?: boolean
  size?: number
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void
  backgroundColor?: string
  expires?: string
  onCloseClick?: () => void
}

const AppChip: React.FC<AppChipProps> = ({
  label,
  showDomain = false,
  history,
  clickable = true,
  size = 1,
  onClick,
  backgroundColor = 'transparent',
  expires,
  onCloseClick
}) => {
  const theme = useTheme()
  const { t } = useTranslation()
  if (typeof label !== 'string') {
    throw new Error('Error in AppChip: label prop must be a string!')
  }
  const { label: normalizedLabel, parsedLabel, appIconImageUrl, setImageError, imageError } = useAppIdentity(label)
  label = normalizedLabel

  // Handle image loading events
  const handleImageLoad = () => {
    setImageError(false)
  }

  const handleImageError = () => {
    setImageError(true)
  }

  return (
    <Stack
      direction="row"
      spacing={2}
      alignItems="center"
      justifyContent="flex-start"
      sx={{
        minHeight: '60px',
        width: '100%',
        p: 1
      }}
    >
      <ChipContainer sx={{ width: '100%' }}>
        <Chip
          style={theme.templates?.chip ? { ...theme.templates.chip({ size, backgroundColor }), height: 'auto' } : {
            height: 'auto',
            minHeight: '48px',
            width: '255px',
            maxWidth: '100%',
            backgroundColor: backgroundColor || theme.tokens.fillTertiary,
            borderRadius: '12px',
            padding: '4px 12px',
            border: 0,
            justifyContent: 'flex-start'
          }}
          label={
            (showDomain && label !== parsedLabel)
              ? <Box sx={{ 
                  textAlign: 'left', 
                  py: 0.5,
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden'
                }}>
                  <Typography
                    variant="subtitle2"
                    sx={{
                      mb: 0.25,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {parsedLabel}
                  </Typography>
                  <Tooltip title={label} arrow placement="bottom">
                    <Typography
                      variant="caption"
                      sx={{
                        color: 'text.secondary',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        display: 'block',
                        // cursor: 'help'
                      }}
                    >
                      {label}
                    </Typography>
                  </Tooltip>
                </Box>
              : <Tooltip title={parsedLabel} arrow placement="bottom">
                  <Typography 
                    variant="subtitle2"
                    sx={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      flex: 1,
                      // cursor: 'help'
                    }}
                  >
                    {parsedLabel}
                  </Typography>
                </Tooltip>
          }
          onDelete={onCloseClick}
          deleteIcon={typeof onCloseClick === 'function' ? <CloseIcon sx={{ fontSize: 18 }} /> : undefined}
          icon={(
            <Badge
              overlap='circular'
              anchorOrigin={{
                vertical: 'bottom',
                horizontal: 'right'
              }}
              badgeContent={
                <Tooltip
                  arrow
                  title={t('app_chip_badge_tooltip')}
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
                      backgroundColor: 'primary.main',
                      color: 'primary.contrastText',
                      width: 18,
                      height: 18,
                      borderRadius: '9px',
                      display: 'flex',
                      justifyContent: 'center',
                      alignItems: 'center',
                      marginRight: '0.2em',
                      marginBottom: '0.2em',
                      border: '2px solid',
                      borderColor: 'background.paper'
                    }}
                  >
                    <HardwareChipOutlineIcon sx={{ fontSize: 12 }} />
                  </Avatar>
                </Tooltip>
              }
            >
              {!imageError ? (
                <Avatar
                  variant='rounded'
                  sx={{
                    width: 36,
                    height: 36,
                    backgroundColor: theme.palette.action.hover,
                    marginRight: '12px',
                    flexShrink: 0
                  }}
                >
                  <Img
                    src={appIconImageUrl}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover'
                    }}
                    alt={t('app_chip_icon_alt', { name: parsedLabel })}
                    onLoad={handleImageLoad}
                    onError={handleImageError}
                  />
                </Avatar>
              ) : (
                <PlaceholderAvatar
                  name={parsedLabel || label}
                  variant="rounded"
                  size={36}
                  sx={{ 
                    marginRight: '12px',
                    flexShrink: 0
                  }}
                />
              )}
            </Badge>
          )}
          // Only clickable chips get a click handler, so MUI renders them as a
          // focusable button and static chips stay plain text (2.1.1, 4.1.2).
          onClick={clickable ? (e: any) => {
            if (typeof onClick === 'function') {
              onClick(e)
            } else {
              e.stopPropagation()
              history.push(
                `/dashboard/app/${encodeURIComponent(label)}`
              )
            }
          } : undefined}
          sx={{
            '& .MuiChip-label': {
              flex: 1,
              overflow: 'hidden',
              padding: '0 8px'
            }
          }}
        />
        {expires && <ExpiryText>{expires}</ExpiryText>}
      </ChipContainer>
    </Stack>
  )
}

export default withRouter(AppChip)
