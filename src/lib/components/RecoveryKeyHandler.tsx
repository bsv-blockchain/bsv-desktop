import { useState, useEffect, FC, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DialogContentText,
  Button,
  FormControlLabel,
  Checkbox,
  Typography,
  Box,
  IconButton,
  Stack
} from '@mui/material'
import BottomSheet from './BottomSheet'

import { Utils } from '@bsv/sdk';
import { alpha } from '@mui/material/styles'
import { WalletContext } from '../WalletContext'

import { toast, toastCopied } from '../utils/toast'
import { visuallyHidden } from '@mui/utils'
import { CheckmarkIcon, CopyOutlineIcon, DownloadOutlineIcon, LockClosedOutlineIcon } from './icons'

const RecoveryKeyHandler: FC = () => {
  const { t } = useTranslation()
  const { managers, setRecoveryKeySaver } = useContext(WalletContext)
  const [open, setOpen] = useState(false)
  const [recoveryKey, setRecoveryKey] = useState<string>('')
  const [affirmative1, setAffirmative1] = useState(false)
  const [affirmative2, setAffirmative2] = useState(false)
  const [affirmative3, setAffirmative3] = useState(false)

  const [resolve, setResolve] = useState<Function>(() => { })
  const [reject, setReject] = useState<Function>(() => { })
  const [copied, setCopied] = useState(false)

  const handleCopy = (data) => {
    navigator.clipboard.writeText(data).then(() => toastCopied(true, t), () => toastCopied(false, t))
    setCopied(true)
    setTimeout(() => {
      setCopied(false)
    }, 2000)
  }

  useEffect(() => {
    setRecoveryKeySaver((): any => {
      return (key: number[]): Promise<true> => {
        return new Promise((resolve, reject) => {
          const keyAsStr = Utils.toBase64(key)
          setResolve(() => { return resolve })
          setReject(() => { return reject })
          setRecoveryKey(keyAsStr)
          setOpen(true)
        })
      }
    })
  }, [managers])

  const onKeySaved = async (): Promise<void> => {
    resolve(true)
    setOpen(false)
  }

  const onAbandon = async (): Promise<void> => {
    reject(new Error('User abandoned the backup process'))
    setOpen(false)
  }

  const handleDownload = async (): Promise<void> => {
    const recoveryKeyData = `Metanet Recovery Key:\n\n${recoveryKey}\n\nSaved: ${new Date()}`
    try {
      // Create a blob from the text data
      const blob = new Blob([recoveryKeyData], { type: 'text/plain' })
      
      // Create a URL for the blob
      const url = URL.createObjectURL(blob)
      
      // Create and configure a download link
      const link = document.createElement('a')
      link.href = url
      link.download = t('recovery_key_file_name') + '.txt'
      
      // Append to document, trigger click, and cleanup
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      
      toast.success(t('recovery_key_download_success'))
    } catch (error) {
      console.error('Download error:', error)
      toast.error(t('recovery_key_download_error'))
    }
  }

  return (
    <BottomSheet
      open={open}
      // A vault step answered only with its own buttons: no close button, and Escape, the scrim and the handle do nothing.
      onClose={() => {}}
      hideClose
      title={t('recovery_key_dialog_title')}
      actions={<>
        <Button
          onClick={onAbandon}
          variant='outlined'
          color='inherit'
          size='large'
          sx={{ flex: 1 }}
        >
          {t('recovery_key_abandon_button')}
        </Button>
        <Button
          onClick={onKeySaved}
          color='success'
          endIcon={<LockClosedOutlineIcon aria-hidden='true' />}
          variant='contained'
          size='large'
          sx={{ flex: 1 }}
          disabled={(!affirmative1) || (!affirmative2) || (!affirmative3)}
        >
          {t('recovery_key_saved_button')}
        </Button>
      </>}
    >
      {/* One Stack spaces the paragraphs (12px). */}
      <Stack gap={1.5}>
        {!affirmative1 && <>
          <DialogContentText sx={{ color: 'text.primary' }}>
            {t('recovery_key_save_instruction')}
          </DialogContentText>
          <Stack gap={2} sx={{ my: 1 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1}>
              <Typography
                variant='body1'
                sx={{
                  fontFamily: theme => theme.fonts.mono,
                  userSelect: 'all',
                  overflow: 'hidden',
                  wordBreak: 'break-all'
                }}
                color='text.primary'>
                {recoveryKey}
              </Typography>
              <IconButton size='large' aria-label={t('funding_copy_tooltip')} onClick={() => handleCopy(recoveryKey)} disabled={copied}>
                {copied ? <CheckmarkIcon aria-hidden='true' /> : <CopyOutlineIcon fontSize='small' aria-hidden='true' />}
              </IconButton>
              {/* Announce the copy without moving focus (WCAG 4.1.3). */}
              <Box component='span' role='status' sx={visuallyHidden}>{copied ? t('trust_entity_copied_tooltip') : ''}</Box>
            </Stack>
            <Button
              variant='contained'
              color='primary'
              startIcon={<DownloadOutlineIcon aria-hidden='true' />}
              onClick={handleDownload}
              fullWidth
              size='large'
            >
              {t('recovery_key_file_button')}
            </Button>
          </Stack>
          <DialogContentText>{t('recovery_key_backup_instructions')}</DialogContentText>
        </>}
        <FormControlLabel
          control={<Checkbox
            checked={affirmative1}
            onChange={() => setAffirmative1(x => !x)}
          />}
          label={t('recovery_key_affirmative_1')}
          labelPlacement="start"
          sx={{ m: 0, p: 0, color: 'text.primary' }}
        />
        {affirmative1 && <>
          <DialogContentText sx={{ color: 'text.primary' }}>
            {t('recovery_key_factors_text')}
          </DialogContentText>
          <DialogContentText variant='subtitle2' sx={{ textAlign: 'center', color: 'text.primary' }}>
            {t('recovery_key_factors_types')}
          </DialogContentText>
          <DialogContentText sx={{ color: 'text.primary' }}>
            {t('recovery_key_loss_warning_text')}
          </DialogContentText>
          <Typography
            variant="subtitle2"
            color="error"
            sx={{
              my: 0.5,
              textAlign: 'center',
              bgcolor: theme => alpha(theme.palette.error.main, 0.1),
              color: theme => theme.palette.mode === 'light' ? theme.palette.error.dark : theme.palette.error.main,
              p: 2,
              borderRadius: 1
            }}
          >
            {t('recovery_key_loss_risk')}
          </Typography>
          <FormControlLabel
            control={<Checkbox
              checked={affirmative3}
              onChange={() => setAffirmative3(x => !x)}
            />}
            label={t('recovery_key_affirmative_3')}
            labelPlacement="start"
            sx={{ m: 0, p: 0, color: 'text.primary' }}
          />
          <FormControlLabel
            control={<Checkbox
              checked={affirmative2}
              onChange={() => setAffirmative2(x => !x)}
            />}
            label={t('recovery_key_affirmative_2')}
            labelPlacement="start"
            sx={{ m: 0, p: 0, color: 'text.primary' }}
          />
        </>}
      </Stack>
    </BottomSheet>
  )
}

export default RecoveryKeyHandler
