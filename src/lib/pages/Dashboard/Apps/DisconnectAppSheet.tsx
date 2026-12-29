/**
 * "Disconnect {app}?": one app's confirmation, from its row menu (Apps) or its Manage access page.
 * Its permission tokens are revoked (a small wallet transaction each), what this computer
 * remembers for it is forgotten (permissions/deviceGrants.ts), and it leaves your apps. It asks
 * again next time for anything it wants.
 */
import { useContext, useState } from 'react'
import { Button, Stack } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { Utils } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import BottomSheet from '../../../components/BottomSheet'
import { toast } from '../../../utils/toast'
import { DEVICE_GRANTS_CHANGED } from '../../../components/permissions/deviceGrants'
import { disconnectApp, originatorOf, type PermissionsRevoker } from './disconnectApps'
import { removeRecentApps } from './getApps'

export default function DisconnectAppSheet ({ app, onClose, onDone }: { app: { domain: string, name: string } | null, onClose: () => void, onDone?: () => void }) {
  const { t } = useTranslation()
  const { managers, activeProfile } = useContext(WalletContext)
  const [busy, setBusy] = useState(false)

  const disconnect = async () => {
    if (!app) return
    setBusy(true)
    try {
      const revoker = managers.permissionsManager as unknown as PermissionsRevoker | undefined
      if (!revoker) throw new Error('no wallet')
      const result = await disconnectApp(revoker, app.domain)
      if (result.cancelled) return
      if (result.revoked.length) {
        window.dispatchEvent(new CustomEvent('protocol-permissions-changed', { detail: { op: 'revoke', originator: originatorOf(app.domain), revoked: result.revoked.map(token => ({ txid: token.txid, outputIndex: token.outputIndex, counterparty: token.counterparty })) } }))
      }
      window.dispatchEvent(new Event(DEVICE_GRANTS_CHANGED))
      if (!result.done) { toast.error(t('appsx_disconnect_failed', { count: 1 })); return }
      const profileId = activeProfile?.id ? Utils.toBase64(activeProfile.id) : ''
      if (profileId && removeRecentApps(profileId, [app.domain])) window.dispatchEvent(new CustomEvent('recentAppsUpdated', { detail: { profileId } }))
      toast.success(t('appaccess_disconnected', { name: app.name }))
      onClose()
      onDone?.()
    } catch {
      toast.error(t('appsx_disconnect_failed', { count: 1 }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <BottomSheet open={!!app} onClose={() => { if (!busy) onClose() }} busy={busy}
      title={app ? t('appaccess_disconnect_confirm_title', { name: app.name }) : ''} description={t('appaccess_disconnect_confirm_body')}
      actions={<Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
        <Button variant="outlined" size="large" sx={{ flex: 1 }} disabled={busy} onClick={onClose}>{t('copy_cancel')}</Button>
        <Button variant="contained" color="error" size="large" sx={{ flex: 1 }} disabled={busy} onClick={() => void disconnect()}>{t('appaccess_disconnect')}</Button>
      </Stack>} />
  )
}
