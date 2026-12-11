import { useState, useContext } from 'react'
import * as secrets from '../../../../services/secrets';
import { useTranslation } from 'react-i18next'
import style from './style'
import {
  Typography,
  Button,
  TextField,
  Box
} from '@mui/material'
import { makeStyles } from '@mui/styles'
import { toast } from '../../../../utils/toast'
import { WalletContext } from '../../../../WalletContext'
import { Utils } from '@bsv/sdk'
import AppLogo
 from '../../../../components/AppLogo'
const useStyles = makeStyles(style, { name: 'PasswordSettings' })

const PasswordSettings = ({ history }) => {
  const { t } = useTranslation()
  const { managers, saveEnhancedSnapshot } = useContext(WalletContext)
  const classes = useStyles()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmitPassword = async e => {
    e.preventDefault()
    try {
      setLoading(true)
      if (password !== confirmPassword) {
        throw new Error(t('recover_password_toast_password_mismatch'))
      }
      await managers.walletManager.changePassword(password)
      secrets.setSnapshot(saveEnhancedSnapshot())
      toast.success(t('recover_password_toast_success'))
      setPassword('')
      setConfirmPassword('')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <Typography variant='h4' component='h2' color='textPrimary' sx={{ mb: 1 }}>{t('settings_password_title')}</Typography>
      <Typography variant='body2' color='textSecondary' sx={{ mb: 3, maxWidth: '68ch' }}>
        {t('settings_password_description')}
      </Typography>
      <form onSubmit={handleSubmitPassword}>
        <TextField
          id='password-new'
          onChange={e => setPassword(e.target.value)}
          label={t('settings_password_new_placeholder')}
          value={password}
          fullWidth
          type='password'
          autoComplete='new-password'
        />
        <TextField
          sx={{ mt: 2 }}
          onChange={e => setConfirmPassword(e.target.value)}
          label={t('settings_password_retype_placeholder')}
          value={confirmPassword}
          fullWidth
          type='password'
          autoComplete='new-password'
        />
        <div className={classes.button_grid}>
          <Button
            id='password-forgot'
            color='primary'
            onClick={() => history.push('/recovery/lost-password')}
          >
            {t('settings_password_forgot')}
          </Button>
          <div />
          {loading
            ? <Box p={3} display="flex" justifyContent="center" alignItems="center" role="status" aria-label={t('a11y_settings_changing_password')}><AppLogo rotate size={75} /></Box>
            : (
              <Button
                color='primary'
                variant='contained'
                type='submit'
              >
                {t('settings_password_change_button')}
              </Button>
            )}
        </div>
      </form>
    </div>
  )
}

export default PasswordSettings
