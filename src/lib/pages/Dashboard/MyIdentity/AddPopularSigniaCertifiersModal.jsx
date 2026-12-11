/* eslint-disable react/prop-types */
import React, { useContext } from 'react'
import { ListItem, List, Link, Typography, Button, DialogContentText } from '@mui/material'
import CustomDialog from '../../../components/CustomDialog/index.js'
import UIContext from '../../../UIContext.js'
import { useTranslation } from 'react-i18next'

const AddPopularSigniaCertifiersModal = ({
  open, setOpen, classes
}) => {
  const { t } = useTranslation()
  const { env } = useContext(UIContext)
  const popularCertifiers = [
    {
      URL: env === 'prod' ? 'https://identicert.me' : 'https://staging.identicert.me',
      name: t('i18nfix_certifier_identicert')
    },
    {
      URL: env === 'prod' ? 'https://socialcert.net' : 'https://staging.socialcert.net',
      name: t('i18nfix_certifier_socialcert')
    },
    {
      URL: env === 'prod' ? 'https://googcert.babbage.systems' : 'https://staging-googcert.babbage.systems',
      name: t('i18nfix_certifier_googcert'),
      hide: true
    }
  ]

  return (
    <CustomDialog
      open={open}
      title={t('i18nfix_register_identity_title')}
      onClose={() => setOpen(false)}
      minWidth='lg'
      sheet
      actions={
        <Button variant='contained' onClick={() => setOpen(false)}>
          {t('shortcuts_done')}
        </Button>
      }
    >
        <form>
          <DialogContentText>{t('i18nfix_register_identity_body')}</DialogContentText>
          <center>
            <List className={classes.oracle_link_container}>
              {popularCertifiers.map((c, i) => {
                if (c.hide) {
                  return null
                }
                return (
                  <ListItem key={i}>
                    <div className={classes.oracle_link}>
                      <Link
                        href={c.URL}
                        target='_blank' rel='noopener noreferrer'
                      >
                        <center>
                          <img src={`${c.URL}/favicon.ico`} className={classes.oracle_icon} />
                          <Typography variant='caption' component='p' sx={{ mt: 0.5 }}>{c.name}</Typography>
                        </center>
                      </Link>
                    </div>
                  </ListItem>
                )
              })}
            </List>
          </center>
        </form>
    </CustomDialog>
  )
}
export default AddPopularSigniaCertifiersModal
