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
  CircularProgress,
  Box,
  FormControl,
  FormLabel,
  RadioGroup,
  FormControlLabel,
  Radio
} from '@mui/material'

import { makeStyles } from '@mui/styles'
import { toast } from '../../utils/toast'
import { WalletContext } from '../../WalletContext.js'
import PhoneEntry from '../../components/PhoneEntry.js'
import { Utils, LookupResolver, Hash } from '@bsv/sdk'
import { derivePresentationKeyFromMnemonic } from '../../utils/keyMaterial.js'
import { CallOutlineIcon, CheckmarkCircleIcon, KeyOutlineIcon, LockClosedOutlineIcon } from '../../components/icons'

const useStyles = makeStyles(style as any, { name: 'RecoverPassword' })

const RecoverPassword: React.FC<any> = ({ history }) => {
  const { t } = useTranslation()
  const { managers, saveEnhancedSnapshot, useWab } = useContext(WalletContext)
  const classes = useStyles()
  const [accordianView, setAccordianView] = useState('auth-method')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [mnemonic, setMnemonic] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  // Shown under the confirm field as well as in the toast (WCAG 3.3.1).
  const [passwordMismatch, setPasswordMismatch] = useState(false)

  // Set authenticated status
  useEffect(() => {
    if (managers.walletManager) {
      setAuthenticated(managers.walletManager.authenticated)
    }
  }, [managers.walletManager])

  const handleConfirmAuthMethod = async (e) => {
    e.preventDefault()

    // Set authentication mode for recovery flow
    managers.walletManager.authenticationFlow = 'existing-user'
    managers.walletManager.authenticationMode = 'presentation-key-and-recovery-key'

    // Move to the appropriate auth method view based on wallet configuration
    setAccordianView(useWab ? 'phone' : 'mnemonic')
  }

  const handleSubmitPhone = async e => {
    e.preventDefault()
    try {
      setLoading(true)
      await managers.walletManager!.startAuth({ phoneNumber: phone })
      setAccordianView('code')
      toast.success(t('recover_password_toast_code_sent'))
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitCode = async e => {
    e.preventDefault()
    try {
      setLoading(true)
      await managers.walletManager!.completeAuth({ phoneNumber: phone, otp: code })
      setAccordianView('recovery-key-final')
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleResendCode = async () => {
    try {
      setLoading(true)
      await managers.walletManager!.startAuth({ phoneNumber: phone })
      toast.success(t('recover_password_toast_code_resent'))
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      await new Promise(resolve => setTimeout(resolve, 2000))
      setLoading(false)
    }
  }

  const handleSubmitMnemonic = async e => {
    e.preventDefault()
    try {
      setLoading(true)

      const presentationKey = derivePresentationKeyFromMnemonic(mnemonic)

      await managers.walletManager!.providePresentationKey(presentationKey)
      setAccordianView('recovery-key-final')
    } catch (e) {
      console.error(e)
      toast.error(e.message || t('recover_password_toast_error_mnemonic'))
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitRecoveryKeyFinal = async e => {
    e.preventDefault()
    try {
      setLoading(true)

      // Provide recovery key stored from first step
      const recoveryKeyBytes = Utils.toArray(recoveryKey, 'base64')
      await managers.walletManager!.provideRecoveryKey(recoveryKeyBytes)

      if (managers.walletManager!.authenticated) {
        setAccordianView('new-password')
        secrets.setSnapshot(saveEnhancedSnapshot())
      } else {
        throw new Error('Couldn\'t sign in. Check your presentation key and recovery key.')
      }
    } catch (e) {
      console.error(e)
      toast.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitPassword = async e => {
    e.preventDefault()

    if (password !== confirmPassword) {
      setPasswordMismatch(true)
      toast.error(t('recover_password_toast_password_mismatch'))
      return
    }
    setPasswordMismatch(false)

    try {
      setLoading(true)
      await managers.walletManager!.changePassword(password)
      secrets.setSnapshot(saveEnhancedSnapshot())
      toast.success(t('recover_password_toast_success'))
      history.push('/dashboard/apps')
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
            {t('recover_password_message_logged_in')}
          </Typography>
          <Button
            color='secondary'
            onClick={async () => {
              if (!window.confirm(t('recover_password_confirm_logout'))) return
              await managers.walletManager!.destroy()
              setAuthenticated(false)
            }}
          >
            {t('recover_password_button_log_out')}
          </Button>
          <Button
            onClick={() => history.go(-1)}
            className={classes.back_button}
          >
            {t('recover_password_button_go_back')}
          </Button>
        </div>
      </main>
    )
  }

  return (
    <main className={classes.content_wrap}>
      <Typography variant='h1' sx={{ mb: 1 }}>
        {t('recover_password_page_title')}
      </Typography>
      <Typography variant='body2' color='textSecondary' sx={{ mb: 3, maxWidth: '68ch' }}>
        {t('recover_password_page_description')}
      </Typography>

      <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'auth-method'}>
        <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
          <KeyOutlineIcon className={classes.expansion_icon} />
          <Typography variant='subtitle1'>
            {t('recover_password_accordion_auth_method')}
          </Typography>
          {accordianView !== 'auth-method' && (
            <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
          )}
        </AccordionSummary>
        <form onSubmit={handleConfirmAuthMethod}>
          <AccordionDetails className={classes.expansion_body}>
            <Typography variant='body2' color='textSecondary' sx={{ mb: 1.5, maxWidth: '68ch' }}>
              {useWab ? t('recover_password_auth_method_description_wab') : t('recover_password_auth_method_description_mnemonic')}
            </Typography>
            <Typography variant='body2' color='textSecondary' sx={{ maxWidth: '68ch' }}>
              {useWab ? t('recover_password_auth_method_needs_wab') : t('recover_password_auth_method_needs_mnemonic')}
            </Typography>
          </AccordionDetails>
          <AccordionActions>
            <Button variant='contained' color='primary' type='submit'>
              {t('recover_password_button_next')}
            </Button>
          </AccordionActions>
        </form>
      </Accordion>

      {useWab && (
        <>
          <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'phone'}>
            <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
              <CallOutlineIcon className={classes.expansion_icon} />
              <Typography variant='subtitle1'>
                {t('recover_password_accordion_phone')}
              </Typography>
              {(accordianView === 'code' || accordianView === 'recovery-key-final' || accordianView === 'new-password') && (
                <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
              )}
            </AccordionSummary>
            <form onSubmit={handleSubmitPhone}>
              <AccordionDetails className={classes.expansion_body}>
                <PhoneEntry value={phone} onChange={setPhone} />
              </AccordionDetails>
              <AccordionActions>
                {loading
                  ? <CircularProgress aria-label={t('a11y_working')} />
                  : (
                    <Button variant='contained' color='primary' type='submit'>
                      {t('recover_password_button_send_code')}
                    </Button>
                  )}
              </AccordionActions>
            </form>
          </Accordion>

          <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'code'}>
            <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
              <CallOutlineIcon className={classes.expansion_icon} />
              <Typography variant='subtitle1'>
                {t('recover_password_accordion_code')}
              </Typography>
              {(accordianView === 'recovery-key-final' || accordianView === 'new-password') && (
                <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
              )}
            </AccordionSummary>
            <form onSubmit={handleSubmitCode}>
              <AccordionDetails className={classes.expansion_body}>
                <TextField
                  onChange={e => setCode(e.target.value)}
                  label={t('recover_password_input_label_code')}
                  fullWidth
                  autoComplete='one-time-code'
                  inputProps={{ inputMode: 'numeric' }}
                />
              </AccordionDetails>
              <AccordionActions>
                <Button
                  color='secondary'
                  onClick={handleResendCode}
                  disabled={loading}
                >
                  {t('recover_password_button_resend_code')}
                </Button>
                {loading
                  ? <CircularProgress aria-label={t('a11y_working')} />
                  : (
                    <Button variant='contained' color='primary' type='submit'>
                      {t('recover_password_button_next')}
                    </Button>
                  )}
              </AccordionActions>
            </form>
          </Accordion>
        </>
      )}

      {!useWab && (
        <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'mnemonic'}>
          <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
            <KeyOutlineIcon className={classes.expansion_icon} />
            <Typography variant='subtitle1'>
              {t('recover_password_accordion_mnemonic')}
            </Typography>
            {(accordianView === 'recovery-key-final' || accordianView === 'new-password') && (
              <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
            )}
          </AccordionSummary>
          <form onSubmit={handleSubmitMnemonic}>
            <AccordionDetails className={classes.expansion_body}>
              <TextField
                value={mnemonic}
                onChange={e => setMnemonic(e.target.value)}
                label={t('recover_password_input_label_mnemonic')}
                fullWidth
                multiline
                rows={3}
                autoComplete='off'
                inputProps={{ spellCheck: false, autoCapitalize: 'none' }}
                placeholder={t('recover_password_input_placeholder_mnemonic')}
              />
            </AccordionDetails>
            <AccordionActions>
              {loading
                ? <CircularProgress aria-label={t('a11y_working')} />
                : (
                  <Button variant='contained' color='primary' type='submit'>
                    {t('recover_password_button_next')}
                  </Button>
                )}
            </AccordionActions>
          </form>
        </Accordion>
      )}

      <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'recovery-key-final'}>
        <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
          <KeyOutlineIcon className={classes.expansion_icon} />
          <Typography variant='subtitle1'>
            {t('recover_password_accordion_recovery_key')}
          </Typography>
          {accordianView === 'new-password' && (
            <CheckmarkCircleIcon className={classes.complete_icon} titleAccess={t('a11y_step_complete')} />
          )}
        </AccordionSummary>
        <form onSubmit={handleSubmitRecoveryKeyFinal}>
          <AccordionDetails className={classes.expansion_body}>
            <TextField
              value={recoveryKey}
              onChange={e => setRecoveryKey(e.target.value)}
              label={t('recover_password_input_label_recovery_key')}
              fullWidth
              helperText={t('recover_password_input_helper_recovery_key')}
              placeholder={t('recover_password_input_placeholder_recovery_key')}
              autoComplete='off'
              inputProps={{ spellCheck: false }}
            />
          </AccordionDetails>
          <AccordionActions>
            {loading
              ? <CircularProgress aria-label={t('a11y_working')} />
              : (
                <Button variant='contained' color='primary' type='submit' disabled={!recoveryKey}>
                  {t('recover_password_button_authenticate')}
                </Button>
              )}
          </AccordionActions>
        </form>
      </Accordion>

      <Accordion slots={{ heading: 'h2' }} expanded={accordianView === 'new-password'}>
        <AccordionSummary tabIndex={-1} aria-disabled='true' className={classes.panel_header}>
          <LockClosedOutlineIcon className={classes.expansion_icon} />
          <Typography variant='subtitle1'>
            {t('recover_password_accordion_new_password')}
          </Typography>
        </AccordionSummary>
        <form onSubmit={handleSubmitPassword}>
          <AccordionDetails className={classes.expansion_body}>
            <TextField
              margin='normal'
              onChange={e => { setPassword(e.target.value); setPasswordMismatch(false) }}
              label={t('recover_password_input_label_password')}
              fullWidth
              type='password'
              autoComplete='new-password'
            />
            <TextField
              margin='normal'
              onChange={e => { setConfirmPassword(e.target.value); setPasswordMismatch(false) }}
              label={t('recover_password_input_label_confirm_password')}
              fullWidth
              type='password'
              autoComplete='new-password'
              error={passwordMismatch}
              helperText={passwordMismatch ? t('recover_password_toast_password_mismatch') : undefined}
            />
          </AccordionDetails>
          <AccordionActions>
            {loading
              ? <CircularProgress aria-label={t('a11y_working')} />
              : (
                <Button variant='contained' color='primary' type='submit'>
                  {t('recover_password_button_finish')}
                </Button>
              )}
          </AccordionActions>
        </form>
      </Accordion>

      <Button
        onClick={() => history.go(-1)}
        className={classes.back_button}
      >
        {t('recover_password_button_go_back')}
      </Button>
    </main>
  )
}

export default RecoverPassword
