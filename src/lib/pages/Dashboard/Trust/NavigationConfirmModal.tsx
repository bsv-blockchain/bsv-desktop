import { Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Button } from '@mui/material'
import { useTranslation } from 'react-i18next'

const NavigationConfirmModal = ({ open, onConfirm, onCancel, children, loading }) => {
  const { t } = useTranslation()
  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!loading) {
          onCancel()
        }
      }}
      aria-labelledby="alert-dialog-title"
      aria-describedby="alert-dialog-description"
      disableEscapeKeyDown={true}
    >
      <DialogTitle id="alert-dialog-title">{t('trust_dialog_unsaved_title')}</DialogTitle>
      <DialogContent>
        <DialogContentText id="alert-dialog-description" component="div" role={loading ? 'status' : undefined}>
          {children || t('trust_dialog_unsaved_message')}
        </DialogContentText>
      </DialogContent>
      {!loading
        ? <DialogActions>
          <Button onClick={onCancel} color="primary">
            {t('a11y_trust_dont_save')}
          </Button>
          <Button onClick={onConfirm} color="primary" variant="contained" autoFocus>
            {t('trust_button_save')}
          </Button>
        </DialogActions>
        : <DialogActions>
          <Button onClick={onCancel} color="primary">
            {t('sync_progress_close_button')}
          </Button>
        </DialogActions>
      }

    </Dialog>
  )
}

export default NavigationConfirmModal
