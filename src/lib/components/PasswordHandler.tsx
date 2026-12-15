import { useState, useEffect, useContext, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Stack, Button, DialogContentText, TextField, InputAdornment, IconButton } from '@mui/material'
import CustomDialog from './CustomDialog'
import { UserContext, UserContextValue } from '../UserContext'

import { toast } from '../utils/toast'
import { WalletContext } from '../WalletContext'
import { EyeOffOutlineIcon, EyeOutlineIcon } from './icons'

const PasswordHandler: React.FC = () => {
  const { t } = useTranslation()
  const {
    onFocusRequested,
    onFocusRelinquished,
    isFocused
  } = useContext<UserContextValue>(UserContext)
  const [wasOriginallyFocused, setWasOriginallyFocused] = useState(false)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [test, setTest] = useState<Function>(() => { })
  const [resolve, setResolve] = useState<Function>(() => { })
  const [reject, setReject] = useState<Function>(() => { })
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  // Inline error so the field itself reports the problem (WCAG 3.3.1, 4.1.3).
  const [passwordError, setPasswordError] = useState(false)
  const { setPasswordRetriever } = useContext(WalletContext)

  const manageFocus = useCallback(() => {
    isFocused().then(wasOriginallyFocused => {
      setWasOriginallyFocused(wasOriginallyFocused)
      if (!wasOriginallyFocused) {
        onFocusRequested()
      }
    })
  }, [isFocused, onFocusRequested])

  // (reason: string, test: (passwordCandidate: string) => boolean) => Promise<string>

  useEffect(() => {
    setPasswordRetriever((): any => {
      return (reason: string, test: (passwordCandidate: string) => boolean): Promise<string> => {
        return new Promise<string>((resolve: Function, reject: Function) => {
          setReason(() => { return reason })
          setTest(() => { return test })
          setResolve(() => { return resolve })
          setReject(() => { return reject })
          setPasswordError(false)
          setOpen(true)
          manageFocus()
        })
      }
    })
  }, [manageFocus, setPasswordRetriever])

  const handleSubmit = async (e: { preventDefault: () => void }) => {
    e.preventDefault()
    // CWI privileged-key tests are async (KDF + decrypt). Always await.
    try {
      const success = await Promise.resolve(test(password))
      if (success) {
        resolve(password)
        setOpen(false)
        setPassword('')
        if (!wasOriginallyFocused) {
          await onFocusRelinquished()
        }
      } else {
        setPasswordError(true)
        toast.error(t('password_incorrect_error'))
      }
    } catch {
      setPasswordError(true)
      toast.error(t('password_incorrect_error'))
    }
  }

  const handleAbort = async () => {
    reject()
    setOpen(false)
    if (!wasOriginallyFocused) {
      await onFocusRelinquished()
    }
  }

  return (
    <CustomDialog
      open={open}
      onClose={() => {
        reject(new Error('User has closed password dialog'))
        setOpen(false)
      }}
      title={t('password_dialog_title')}
      sheet
      actions={<>
        <Button
          color='inherit'
          variant='outlined'
          size='large'
          sx={{ flex: 1 }}
          onClick={handleAbort}
        >
          {t('password_cancel_button')}
        </Button>
        {/* In the sheet's footer, outside the form: form= keeps it the form's submit button. */}
        <Button
          color='primary'
          variant='contained'
          size='large'
          sx={{ flex: 1 }}
          type='submit'
          form='password-handler-form'
        >
          {t('password_ok_button')}
        </Button>
      </>}
    >
      <form id='password-handler-form' onSubmit={handleSubmit}>
        {/* A Stack spaces the text and field. */}
        <Stack gap={2}>
          <DialogContentText>
            {reason}
          </DialogContentText>
          <TextField
            id='password-handler-input'
            label={t('password_input_label')}
            autoFocus
            fullWidth
            autoComplete='current-password'
            type={showPassword ? 'text' : 'password'}
            onChange={e => { setPassword(e.target.value); setPasswordError(false) }}
            error={passwordError}
            helperText={passwordError ? <span role='alert'>{t('password_incorrect_error')}</span> : undefined}
            InputProps={{
              endAdornment: (
                <InputAdornment position='end'>
                  <IconButton
                    aria-label={t('password_toggle_aria_label')}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                    edge='end'
                    style={{ color: 'inherit' }}
                  >
                    {showPassword ? <EyeOutlineIcon aria-hidden='true' /> : <EyeOffOutlineIcon aria-hidden='true' />}
                  </IconButton>
                </InputAdornment>
              )
            }}
          />
        </Stack>
      </form>
    </CustomDialog>
  )
}

export default PasswordHandler
