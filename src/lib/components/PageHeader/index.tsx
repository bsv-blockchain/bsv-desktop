/* eslint-disable react/prop-types */
import React, { FC } from 'react'
import { Typography, Button, IconButton, Theme } from '@mui/material'

import makeStyles from '@mui/styles/makeStyles'
import style from './style'
import { Img } from '@bsv/uhrp-react'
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
  buttonTitle,
  buttonIcon,
  onClick,
  history,
  showButton = true,
  showBackButton = true,
  onBackClick,
}) => {
  const classes = useStyles()
  const { t } = useTranslation()

  return (
    <div>
      <div className={(classes as any).top_grid}>
        {showBackButton && (
          <div>
            <IconButton
              className={(classes as any).back_button}
              onClick={onBackClick || (() => history.go(-1))}
              size="large"
              aria-label={t('back_button')}
            >
              <ArrowBackIcon />
            </IconButton>
          </div>
        )}
        <div>
          {/* Decorative: the title is right next to it (WCAG 1.1.1). */}
          <Img
            className={(classes as any).app_icon}
            src={icon}
            alt=""
          />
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
