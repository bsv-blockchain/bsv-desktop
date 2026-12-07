import { useState, useContext, useCallback } from 'react'
import * as secrets from '../../../../services/secrets';
import { useTranslation } from 'react-i18next'
import {
  Typography, Button, CircularProgress
} from '@mui/material'
import { toast } from '../../../../utils/toast'
import { makeStyles } from '@mui/styles'
import { WalletContext } from '../../../../WalletContext'
import { Utils } from '@bsv/sdk'

const useStyles = makeStyles(theme => ({
  button_grid: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr auto',
    gridGap: (theme as any).spacing(2)
  }
}), { name: 'RecoveryKey' })

interface RecoveryKeySettingsProps {
  history: any;
  onViewKey?: (key: string) => void;
}

const RecoveryKeySettings: React.FC<RecoveryKeySettingsProps> = ({ history, onViewKey }) => {
  const { t } = useTranslation()
  const { managers, saveEnhancedSnapshot } = useContext(WalletContext)
  const [recoveryKey, setRecoveryKey] = useState('')
  const [showLoading, setShowLoading] = useState(false)
  const [changeLoading, setChangeLoading] = useState(false)
  const classes = useStyles()

  const handleViewKey = async () => {
    try {
      if (recoveryKey) {
        setRecoveryKey('')
        return
      }
      setShowLoading(true)
      const key = Utils.toBase64(await managers.walletManager.getRecoveryKey())
      setRecoveryKey(key)
      if (onViewKey) {
        onViewKey(key)
        setRecoveryKey('')
      }
    } catch (error) {
      toast.error(error.message)
    } finally {
      setShowLoading(false)
    }
  }

  const handleChangeKey = async () => {
    try {
      setChangeLoading(true)
      await managers.walletManager.changeRecoveryKey()
      setRecoveryKey('')
      secrets.setSnapshot(saveEnhancedSnapshot())
      toast.success(t('i18nfix_recovery_key_changed'))
    } catch (e) {
      toast.error(e.message)
    } finally {
      setChangeLoading(false)
    }
  }

  return (
    <>
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
        {t('settings_recovery_key_title')}
      </Typography>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 3, maxWidth: '68ch' }}>
        {t('settings_recovery_key_description')}
      </Typography>
      <div className={classes.button_grid}>
        {showLoading
          ? <CircularProgress aria-label={t('a11y_settings_loading_recovery_key')} />
          : (
            <Button
              id='recovery-key-view'
              color='primary'
              onClick={handleViewKey}
            >
              {t('settings_recovery_key_view_button')}
            </Button>
          )}
        <div />
        {changeLoading
          ? <CircularProgress aria-label={t('a11y_settings_changing_recovery_key')} />
          : (
            <Button
              id='recovery-key-change'
              onClick={handleChangeKey}
              color='primary'
              variant='contained'
            >
              {t('settings_recovery_key_change_button')}
            </Button>
          )}
      </div>
    </>
  )
}

export default RecoveryKeySettings
