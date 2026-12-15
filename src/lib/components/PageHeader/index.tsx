/* eslint-disable react/prop-types */
import React, { FC } from 'react'
import { Typography, Button, IconButton, Theme } from '@mui/material'

import makeStyles from '@mui/styles/makeStyles'
import style from './style'
import { Img } from '@bsv/uhrp-react'
import { useEffect, useState } from 'react'
import { deterministicImage } from '../../utils/deterministicImage'
import { Styles } from '@mui/styles'
import { useTranslation } from 'react-i18next'
import { ArrowBackIcon } from '../icons'

const useStyles = makeStyles(style as Styles<Theme, {}, keyof typeof style>, { name: 'pageHeader' })

interface History {
  go: (n: number) => void
}

interface PageHeaderProps {
  title: string
  subheading: string | React.ReactNode
  icon: string
  /** a picture of its own in place of `icon` (an app's tile, with its fallbacks) */
  iconNode?: React.ReactNode
  buttonTitle: string
  buttonIcon?: React.ReactNode
  onClick: () => void
  history: History
  showButton?: boolean
  showBackButton?: boolean
  onBackClick?: () => void
}

const PageHeader: FC<PageHeaderProps> = ({
  title,
  subheading,
  icon,
  iconNode,
  buttonTitle,
  buttonIcon,
  onClick,
  history,
  showButton = true,
  showBackButton = true,
  onBackClick,
}) => {
  const classes = useStyles()
  // A picture that can't be loaded gives way to the pattern made from the title (as the chips draw one).
  const [brokenIcon, setBrokenIcon] = useState(false)
  useEffect(() => { setBrokenIcon(false) }, [icon])
  const { t } = useTranslation()

  return (
    <div>
      {/* Back: on its own line above the header, as a small text button (as Collectibles' "All collections"). */}
      {showBackButton && (
        <Button
          onClick={onBackClick || (() => history.go(-1))}
          size="small"
          startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />}
          sx={{ color: 'text.secondary', marginInlineStart: -1, mb: 1.5, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } }}
        >
          {t('back_button')}
        </Button>
      )}
      <div className={(classes as any).top_grid}>
        <div>
          {/* Decorative: the title is right next to it (WCAG 1.1.1). */}
          {iconNode ?? <Img
            className={(classes as any).app_icon}
            src={brokenIcon ? deterministicImage(title) : icon}
            alt=""
            onError={() => setBrokenIcon(true)}
          />}
        </div>
        <div>
          <Typography variant="h1" color="textPrimary">
            {title}
          </Typography>
          {/* 8px between the title and its subtitle. */}
          {typeof subheading === 'string' ? (
            <Typography variant="body2" color="textSecondary" sx={{ mt: 1, maxWidth: '68ch' }}>{subheading}</Typography>
          ) : (
            <div className={(classes as any).subheading}>{subheading}</div>
          )}
        </div>
        <div className={(classes as any).action_cell}>
          {showButton && (
            <Button
              className={(classes as any).action_button}
              variant="contained"
              color="primary"
              size="large"
              endIcon={buttonIcon}
              onClick={onClick}
            >
              {buttonTitle}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

export default PageHeader
