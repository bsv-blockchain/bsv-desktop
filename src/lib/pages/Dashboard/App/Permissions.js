import React from 'react'
import ProtocolPermissionList from '../../../components/ProtocolPermissionList/index'
import SpendingAuthorizationList from '../../../components/SpendingAuthorizationList/index'
import BasketAccessList from '../../../components/BasketAccessList/index'
import CertificateAccessList from '../../../components/CertificateAccessList'
import { Typography } from '@mui/material'

export default ({ domain }) => {
  return (
    <>
      <Typography variant='h4' component='h2' sx={{ mb: 1 }}>Spending authorizations</Typography>
      <Typography variant='body2' color='text.secondary' sx={{ mb: 2, maxWidth: '68ch' }}>
        Amounts you have allowed this app to spend.
      </Typography>
      <SpendingAuthorizationList app={domain} />
      <Typography variant='h4' component='h2' sx={{ mt: 4, mb: 1 }}>Data permissions</Typography>
      <Typography variant='body2' color='text.secondary' sx={{ mb: 2, maxWidth: '68ch' }}>
        Kinds of information you have allowed this app to use.
      </Typography>
      <ProtocolPermissionList app={domain} />
      <Typography variant='h4' component='h2' sx={{ mt: 4, mb: 1 }}>Basket access</Typography>
      <Typography variant='body2' color='text.secondary' sx={{ mb: 2, maxWidth: '68ch' }}>
        Token baskets this app can access.
      </Typography>
      <BasketAccessList app={domain} />
      <Typography variant='h4' component='h2' sx={{ mt: 4, mb: 1 }}>Certificate access</Typography>
      <Typography variant='body2' color='text.secondary' sx={{ mb: 2, maxWidth: '68ch' }}>
        Certificate fields this app can access.
      </Typography>
      <CertificateAccessList app={domain} />
    </>
  )
}
