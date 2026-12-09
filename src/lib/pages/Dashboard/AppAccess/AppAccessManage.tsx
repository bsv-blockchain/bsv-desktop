/**
 * The bottom of an app's Manage access page:
 *
 * - "Saved on this computer": approvals that couldn't be saved with the wallet (no money for the
 *   permission token) and are kept here instead (permissions/deviceGrants.ts). They don't show in
 *   the lists above (those read the wallet's tokens), so each gets its own Remove here.
 * - "Disconnect": everything the app holds goes. Its permission tokens are revoked (a small
 *   wallet transaction each, as Apps → Disconnect unused does), what's saved here is forgotten,
 *   and the app leaves your apps. It asks again for anything it wants next time.
 */
import SessionAccessList from '../../../components/SessionAccessList'
import { useCallback, useEffect, useState } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../utils/toast'
import { currentBlockScope } from '../../../components/permissions/blockedApps'
import { DEVICE_GRANTS_CHANGED, deviceGrantsFor, forgetDeviceGrant, type DeviceGrant } from '../../../components/permissions/deviceGrants'
import DisconnectAppSheet from '../Apps/DisconnectAppSheet'

export default function AppAccessManage ({ domain, name }: { domain: string, name: string }) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const scope = currentBlockScope()
  const [grants, setGrants] = useState<DeviceGrant[]>(() => deviceGrantsFor(domain, scope))
  const [confirming, setConfirming] = useState(false)

  const reload = useCallback(() => setGrants(deviceGrantsFor(domain, scope)), [domain, scope])
  useEffect(() => {
    reload()
    window.addEventListener(DEVICE_GRANTS_CHANGED, reload)
    return () => window.removeEventListener(DEVICE_GRANTS_CHANGED, reload)
  }, [reload])

  const describe = (grant: DeviceGrant) =>
    grant.kind === 'protocol' ? t('devgrant_protocol', { name: grant.name })
      : grant.kind === 'basket' ? t('devgrant_basket', { name: grant.name })
        : t('devgrant_certificate')
  const until = (grant: DeviceGrant) => grant.expiry === 0
    ? t('devgrant_always')
    : t('devgrant_until', { date: new Date(grant.expiry).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }) })

  const remove = (grant: DeviceGrant) => {
    forgetDeviceGrant(grant.key)
    window.dispatchEvent(new Event(DEVICE_GRANTS_CHANGED))
    reload()
    toast.success(t('devgrant_removed'))
  }

  return (
    <Stack gap={3} sx={{ mt: 4 }}>
      {/* Approvals that hold until the wallet locks, with nothing saved (shown only when there are some). */}
      <SessionAccessList originator={domain} />

      {grants.length > 0 && <Box component="section" aria-labelledby="device-grants-title">
        <Typography id="device-grants-title" variant="h3" component="h2" sx={{ mb: 0.5 }}>{t('devgrant_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, maxWidth: '64ch' }}>{t('devgrant_body')}</Typography>
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden' }}>
          {grants.map((grant, i) => (
            <Box component="li" key={grant.key} sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 2.5, py: 1.75, borderTop: i ? theme => `1px solid ${theme.tokens.hairline}` : 'none' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle1">{describe(grant)}</Typography>
                <Typography variant="body2" color="text.secondary">{until(grant)}</Typography>
              </Box>
              <Button color="error" variant="outlined" onClick={() => remove(grant)} aria-label={t('devgrant_remove_label', { what: describe(grant) })}>{t('devgrant_remove')}</Button>
            </Box>
          ))}
        </Box>
      </Box>}

      <Box component="section" aria-labelledby="disconnect-app-title" sx={{ bgcolor: 'background.paper', borderRadius: 4, p: { xs: 2, sm: 2.5 }, display: 'flex', alignItems: { sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 2 }}>
        <Box sx={{ flex: 1 }}>
          <Typography id="disconnect-app-title" variant="subtitle1">{t('appaccess_disconnect_title', { name })}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '60ch' }}>{t('appaccess_disconnect_body')}</Typography>
        </Box>
        <Button color="error" variant="contained" onClick={() => setConfirming(true)} sx={{ flexShrink: 0 }}>{t('appaccess_disconnect')}</Button>
      </Box>

      <DisconnectAppSheet app={confirming ? { domain, name } : null} onClose={() => setConfirming(false)} onDone={() => history.push('/dashboard/apps')} />
    </Stack>
  )
}
