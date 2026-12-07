import { useState, useEffect, useContext } from 'react'
import * as secrets from '../../services/secrets';
import { useTranslation } from 'react-i18next'
import style from './style.js'
import {
  Accordion,
  AccordionSummary,
  AccordionDetails,
  AccordionActions,
  Typography,
  Button,
  TextField,
  CircularProgress
} from '@mui/material'

import { makeStyles } from '@mui/styles'
import { toast } from '../../utils/toast'
import { WalletContext } from '../../WalletContext.js'
import { Utils, LookupResolver, Hash, Transaction } from '@bsv/sdk'
import { OverlayUMPTokenInteractor } from '@bsv/wallet-toolbox-client'
import { CheckmarkCircleIcon, KeyOutlineIcon, LockClosedOutlineIcon } from '../../components/icons'

const useStyles = makeStyles(style as any, { name: 'RecoverPresentationKey' })

const RecoverPresentationKey: React.FC<any> = ({ history }) => {
  const { t } = useTranslation()
  const { managers, saveEnhancedSnapshot, network } = useContext(WalletContext)
  const classes = useStyles()
  const [accordianView, setAccordianView] = useState('recovery-key')
  const [password, setPassword] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [loading, setLoading] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)

  // Set authenticated status
  useEffect(() => {
    if (managers.walletManager) {
      setAuthenticated(managers.walletManager.authenticated)
    }
  }, [managers.walletManager])

  const handleSubmitRecoveryKey = async e => {
    e.preventDefault()
    try {
      setLoading(true)

      // Convert recovery key from base64 to bytes
      const recoveryKeyBytes = Utils.toArray(recoveryKey, 'base64')
      
      managers.walletManager.authenticationFlow = 'existing-user'
      managers.walletManager.authenticationMode = 'recovery-key-and-password'
      await managers.walletManager!.provideRecoveryKey(recoveryKeyBytes)

      setAccordianView('password')
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitPassword = async e => {
    e.preventDefault()
    try {
      setLoading(true)

      // Provide password to complete authentication
      await managers.walletManager!.providePassword(password)

      if (managers.walletManager!.authenticated) {
        secrets.setSnapshot(saveEnhancedSnapshot())
        toast.success(t('recover_key_toast_success'))
        history.push('/dashboard/apps')
      } else {
        throw new Error('Couldn\'t sign in. Check your password and try again.')
      }
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  if (authenticated) {
    return (
      <main className={classes.content_wrap}>
        <div className={classes.panel_body}>
          <Typography sx={{ mb: 1.5 }}>
            {t('recover_key_message_logged_in')}
          </Typography>
          <Button
            color='secondary'
            onClick={async () => {
              if (!window.confirm(t('recover_key_confirm_logout'))) return
              await managers.walletManager!.destroy()
              setAuthenticated(false)
            }}
          >
            {t('recover_key_button_log_out')}
          </Button>
          <Button
            onClick={() => history.go(-1)}
            className={classes.back_button}
          >
            {t('recovery_button_go_back')}
          </Button>
        </div>
      </main>
    )
  }

  return (
    <main className={classes.content_wrap}>
      <Typography variant='h1' sx={{ mb: 1 }}>
        {t('recover_key_page_title')}
      </Typography>
      <Typography variant='body2' color='textSecondary' sx={{ mb: 3, maxWidth: '68ch' }}>
        {t('recover_key_page_description')}
      </Typography>

      <Accordion slots={{ heading: 'h2' }}
        expanded={accordianView === 'recovery-key'}
      >
        <AccordionSummary tabIndex={-1} aria-disabled='true'
          className={classes.panel_header}
        >
          <KeyOutlineIcon className={classes.expansion_icon} />
          <Typography
            variant='subtitle1'
          >
            {t('recover_key_accordion_recovery_key')}
          </Typography>
          {accordianView === 'password' && (
            <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
          )}
        </AccordionSummary>
        <form onSubmit={handleSubmitRecoveryKey}>
          <AccordionDetails
            className={classes.expansion_body}
          >
            <TextField
              onChange={e => setRecoveryKey(e.target.value)}
              label={t('recover_key_input_label_recovery_key')}
              fullWidth
              autoComplete='off'
              inputProps={{ spellCheck: false }}
            />
          </AccordionDetails>
          <AccordionActions>
            {loading
              ? <CircularProgress aria-label={t('a11y_working')} />
              : (
                <Button
                  variant='contained'
                  color='primary'
                  type='submit'
                >
                  {t('recover_key_button_next')}
                </Button>
              )}
          </AccordionActions>
        </form>
      </Accordion>

      <Accordion slots={{ heading: 'h2' }}
        expanded={accordianView === 'password'}
      >
        <AccordionSummary tabIndex={-1} aria-disabled='true'
          className={classes.panel_header}
        >
          <LockClosedOutlineIcon className={classes.expansion_icon} />
          <Typography
            variant='subtitle1'
          >
            {t('recover_key_accordion_password')}
          </Typography>
        </AccordionSummary>
        <form onSubmit={handleSubmitPassword}>
          <AccordionDetails
            className={classes.expansion_body}
          >
            <TextField
              onChange={e => setPassword(e.target.value)}
              label={t('recover_key_input_label_password')}
              fullWidth
              type='password'
              autoComplete='current-password'
            />
          </AccordionDetails>
          <AccordionActions>
            {loading
              ? <CircularProgress aria-label={t('a11y_working')} />
              : (
                <Button
                  variant='contained'
                  color='primary'
                  type='submit'
                >
                  {t('recover_key_button_recover')}
                </Button>
              )}
          </AccordionActions>
        </form>
      </Accordion>

      <Button
        onClick={() => history.go(-1)}
        className={classes.back_button}
      >
        {t('recovery_button_go_back')}
      </Button>
    </main>
  )
}

export default RecoverPresentationKey
