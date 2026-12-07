/* eslint-disable react/prop-types */
import React, { useContext } from 'react'
import { ListItem, List, Link, Typography, Button, DialogContentText } from '@mui/material'
import CustomDialog from '../../../components/CustomDialog/index.js'
import UIContext from '../../../UIContext.js'

const AddPopularSigniaCertifiersModal = ({
  open, setOpen, classes
}) => {
  const { env } = useContext(UIContext)
  const popularCertifiers = [
    {
      URL: env === 'prod' ? 'https://identicert.me' : 'https://staging.identicert.me',
      name: 'IdentiCert (Government ID)'
    },
    {
      URL: env === 'prod' ? 'https://socialcert.net' : 'https://staging.socialcert.net',
      name: 'SocialCert (social accounts, phone or email)'
    },
    {
      URL: env === 'prod' ? 'https://googcert.babbage.systems' : 'https://staging-googcert.babbage.systems',
      name: 'GoogCert (Google account)',
      hide: true
    }
  ]

  return (
    <CustomDialog
      open={open}
      title='Register your identity'
      onClose={() => setOpen(false)}
      minWidth='lg'
      sheet
      actions={
        <Button variant='contained' onClick={() => setOpen(false)}>
          Done
        </Button>
      }
    >
        <form>
          <DialogContentText>Get a certificate from a certifier so other people can find you by name.
          </DialogContentText>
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
