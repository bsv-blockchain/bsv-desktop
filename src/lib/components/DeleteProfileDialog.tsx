/**
 * Delete the open profile, for wallets whose profiles can be deleted (WAB / advanced wallets:
 * CWIStyleWalletManager.deleteProfile). Recovery-phrase profiles are only ever hidden.
 *
 * Deleting drops the profile's keys from the wallet for good, so it is refused while the profile
 * holds any money (or its balance can't be read): its balance is read first, and only an empty
 * profile can go. Then typing the profile's name says "I mean it", and this computer's password
 * (or Touch ID) says "it's me", as Remove wallet does. The default profile is never offered.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../WalletContext'
import { loadAccountBalance } from '../utils/loadAccountBalance'
import { plainWalletError } from '../utils/walletErrors'
import { useReauth } from './ReauthSheet'
import { typedProfileName } from '../services/profileOrder'
import { CheckmarkCircleIcon, CloseCircleIcon, WalletOutlineIcon } from './icons'

type Balance = { state: 'checking' } | { state: 'empty' } | { state: 'funded' } | { state: 'unknown' }


export default function DeleteProfileDialog({ open, name, onClose, onDelete }: { open: boolean; name: string; onClose: () => void; onDelete: () => Promise<void> }) {
  const { t } = useTranslation()
  const { managers, adminOriginator, activeProfile } = useContext(WalletContext)
  const reauth = useReauth()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [balance, setBalance] = useState<Balance>({ state: 'checking' })

  const check = useCallback(() => {
    const source = managers.permissionsManager
    setBalance({ state: 'checking' })
    if (!source) { setBalance({ state: 'unknown' }); return () => {} }
    let alive = true
    loadAccountBalance(source, adminOriginator)
      .then(amount => { if (alive) setBalance({ state: amount > 0 ? 'funded' : 'empty' }) })
      .catch(() => { if (alive) setBalance({ state: 'unknown' }) })
    return () => { alive = false }
  }, [managers.permissionsManager, adminOriginator])

  useEffect(() => {
    if (!open) return
    setTyped(''); setError('')
    return check()
  }, [open, check, activeProfile?.identityKey])

  const can = balance.state === 'empty' && typedProfileName(typed, name) && !busy
  const confirm = () => {
    if (!can) return
    void reauth.run(t('profiles_delete_title', { name }), async () => {
      setBusy(true)
      setError('')
      try {
        await onDelete()
        onClose()
      } catch (e: any) {
        setError(plainWalletError(e?.message || '') || t('profiles_delete_failed'))
      } finally { setBusy(false) }
    })
  }

  const line = (icon: JSX.Element, text: string) => <Stack component="li" direction="row" gap={1.5} alignItems="flex-start">
    <Box aria-hidden="true" sx={{ mt: '1px', display: 'flex', flexShrink: 0 }}>{icon}</Box>
    <Typography variant="body2">{text}</Typography>
  </Stack>

  return <Dialog open={open} onClose={() => !busy && onClose()} fullWidth maxWidth="xs" aria-labelledby="delete-profile-title" aria-describedby="delete-profile-description"
    PaperProps={{ sx: { borderRadius: 6, p: 1 } }}>
    <DialogContent sx={{ pt: 3 }}>
      <Typography id="delete-profile-title" variant="h4" component="h2" sx={{ textAlign: 'center', mb: 2.5, textWrap: 'balance' }}>{t('profiles_delete_title', { name })}</Typography>
      <Stack id="delete-profile-description" component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0, mb: 2.5 }}>
        {line(<CloseCircleIcon sx={{ fontSize: 18, color: theme => theme.tokens.error }} />, t('profiles_delete_gone'))}
        {line(<CheckmarkCircleIcon sx={{ fontSize: 18, color: theme => theme.tokens.success }} />, t('profiles_delete_others_stay'))}
        {line(<WalletOutlineIcon sx={{ fontSize: 18, color: 'text.secondary' }} />, t('profiles_delete_money_rule'))}
      </Stack>

      {/* The balance decides: only an empty profile can be deleted. Announced as it changes. */}
      <Box role="status" aria-live="polite">
        {balance.state === 'checking' && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('profiles_delete_checking')}</Typography>}
        {balance.state === 'funded' && <Alert severity="error" sx={{ mb: 2 }}>{t('profiles_delete_has_money')}</Alert>}
        {balance.state === 'unknown' && <Alert severity="warning" sx={{ mb: 2 }} action={<Button size="small" onClick={() => { check() }}>{t('profiles_delete_retry')}</Button>}>{t('profiles_delete_balance_unknown')}</Alert>}
      </Box>

      {balance.state === 'empty' && <TextField fullWidth size="small" label={t('profiles_delete_type_name', { name })} value={typed} onChange={event => setTyped(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') confirm() }} disabled={busy} autoComplete="off" autoFocus />}
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1, '& > :not(style) ~ :not(style)': { ml: 0 } }}>
      <Button size="large" onClick={onClose} disabled={busy} sx={{ flex: 1, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}>{t('sec_check_cancel')}</Button>
      <Button size="large" color="error" variant="contained" onClick={confirm} disabled={!can} sx={{ flex: 1 }}>{busy ? t('profiles_delete_deleting') : t('profiles_delete_button')}</Button>
    </DialogActions>
    {reauth.sheet}
  </Dialog>
}
