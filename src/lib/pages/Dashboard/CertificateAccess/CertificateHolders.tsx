/**
 * "Apps that can see it" on a certificate type's page: each app holding access to this type,
 * with what it can see and until when, and Revoke (after a confirmation). Read from the
 * permissions manager's certificate grants, filtered by type (holdersModel.ts).
 */
import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Paper, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { PermissionToken } from '@bsv/wallet-toolbox-client'

import { WalletContext } from '../../../WalletContext'
import AppTile from '../../../components/AppTile'
import AppTrustBadge from '../../../components/permissions/AppTrustBadge'
import { useAppIdentity } from '../../../components/AppChip/useAppIdentity'
import { EmptyState } from '../../../components/art/EmptyState'
import { PermissionsArt } from '../../../components/art/PermissionsArt'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { toast } from '../../../utils/toast'
import LoadFailed from '../LoadFailed'
import { useAccessListKeys } from '../useAccessListKeys'
import { ROVING_LIST_SX } from '../useRovingList'
import { certificateHolders, fieldNames, holderExpiry, type CertificateHolder } from './holdersModel'

type Holder = CertificateHolder<PermissionToken>

export default function CertificateHolders({ certType, fields = {} }: {
  certType: string
  /** the type's field descriptions, for friendly field names */
  fields?: Record<string, { friendlyName?: string }>
}) {
  const { t } = useTranslation()
  const { managers } = useContext(WalletContext)
  const permissions = managers?.permissionsManager
  const [holders, setHolders] = useState<Holder[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [confirming, setConfirming] = useState<Holder | null>(null)
  const [revoking, setRevoking] = useState(false)

  const load = useCallback(async () => {
    if (!permissions) return
    try {
      const grants = await permissions.listCertificateAccess({ certType })
      setHolders(certificateHolders(grants, certType))
      setStatus('ready')
    } catch (problem) {
      console.warn('[CertificateHolders] Couldn\'t list certificate access:', problem)
      setStatus(current => current === 'ready' ? current : 'failed')
    }
  }, [permissions, certType])

  useEffect(() => { setStatus('loading'); void load() }, [load])
  // Revoked elsewhere (an app's page, the permissions page): drop it here too.
  useEffect(() => {
    const refresh = () => { void load() }
    window.addEventListener('cert-access-changed', refresh)
    return () => window.removeEventListener('cert-access-changed', refresh)
  }, [load])

  const roving = useAccessListKeys(holders, { name: holder => holder.originator, onRevoke: holder => setConfirming(holder) })

  const revoke = async () => {
    if (!confirming || !permissions) return
    setRevoking(true)
    let failed = false
    for (const grant of confirming.grants) {
      try { await permissions.revokePermission(grant) } catch (problem) { failed = true; console.error('[CertificateHolders] Revoke failed:', problem) }
    }
    window.dispatchEvent(new CustomEvent('cert-access-changed', { detail: { originator: confirming.originator } }))
    if (failed) toast.error(t('cert_access_list_revoke_error'))
    setRevoking(false)
    setConfirming(null)
    await load()
  }

  const heading = <Typography id="certificate-holders-heading" variant="h5" component="h2" sx={{ mt: 4, mb: 1.5 }}>{t('trustx_cert_holders_title')}</Typography>

  if (status === 'loading') return <>
    {heading}
    <SkeletonRegion label={t('trustx_cert_holders_loading')} sx={{ bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden' }}>
      <SkeletonList count={2} />
    </SkeletonRegion>
  </>

  return <>
    {heading}
    <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden' }}>
      {status === 'failed'
        ? <LoadFailed compact title={t('trustx_cert_holders_failed')} onRetry={() => { setStatus('loading'); void load() }} />
        : holders.length === 0
          ? <EmptyState compact art={<PermissionsArt scale={0.7} />} title={t('trustx_cert_holders_empty')} />
          : <Box component="ul" aria-labelledby="certificate-holders-heading" {...roving.containerProps} sx={{ m: 0, p: 0, listStyle: 'none', ...ROVING_LIST_SX }}>
            {holders.map((holder, index) => <HolderRow key={holder.originator} holder={holder} index={index} itemProps={roving.itemProps(index)} fieldLabels={fieldNames(holder.fields, fields)} onRevoke={() => setConfirming(holder)} />)}
          </Box>}
    </Paper>

    <Dialog open={!!confirming} onClose={() => { if (!revoking) setConfirming(null) }} aria-labelledby="certificate-holder-revoke-title" aria-describedby="certificate-holder-revoke-body">
      <DialogTitle id="certificate-holder-revoke-title">{t('cert_access_list_revoke_dialog_title')}</DialogTitle>
      <DialogContent>
        <DialogContentText id="certificate-holder-revoke-body">{t('trustx_cert_revoke_body', { app: confirming ? siteOf(confirming.originator) : '' })}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button disabled={revoking} onClick={() => setConfirming(null)}>{t('cert_access_list_cancel')}</Button>
        <Button color="error" disabled={revoking} onClick={() => void revoke()} startIcon={revoking ? <CircularProgress size={16} color="inherit" aria-label={t('spending_auth_list_revoking')} /> : null}>{t('cert_access_list_revoke')}</Button>
      </DialogActions>
    </Dialog>
  </>
}

/** "name, email and phone", in the reader's language (a plain comma list where Intl can't). */
function listOf(items: string[], language: string): string {
  const ListFormat = (Intl as unknown as { ListFormat?: new (locale: string, options: { type: string }) => { format: (list: string[]) => string } }).ListFormat
  try { if (ListFormat) return new ListFormat(language, { type: 'conjunction' }).format(items) } catch { /* fall through */ }
  return items.join(', ')
}

const siteOf = (originator: string) => originator.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '')

/** One app: its tile, name and site, what it sees, until when, and Revoke. */
function HolderRow({ holder, index, itemProps, fieldLabels, onRevoke }: {
  holder: Holder
  index: number
  itemProps: Record<string, unknown>
  fieldLabels: string[]
  onRevoke: () => void
}) {
  const { t, i18n } = useTranslation()
  const { label, parsedLabel } = useAppIdentity(holder.originator)
  const name = parsedLabel || label
  const nameId = `certificate-holder-${index}-name`
  const ends = holderExpiry(holder.expiry)
  const fieldList = useMemo(() => fieldLabels.length ? listOf(fieldLabels, i18n.language) : '', [fieldLabels, i18n.language])
  const expiryText = ends.kind === 'never' ? t('trustx_cert_holder_no_expiry')
    : ends.kind === 'expired' ? t('idprof_cert_expired')
      : t('idprof_cert_expires', { date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(ends.at) })
  return <Stack component="li" direction="row" alignItems="center" gap={2} {...itemProps} aria-labelledby={nameId}
    sx={{ px: 3, py: 2, position: 'relative', ...(index > 0 ? { '&::before': { content: '""', position: 'absolute', top: 0, left: 24, right: 0, height: '1px', bgcolor: 'divider' } } : {}) }}>
    <AppTile name={name} domain={label} size={40} />
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Stack direction="row" alignItems="center" gap={0.75} sx={{ minWidth: 0 }}>
        <Typography id={nameId} variant="subtitle2" component="h3" noWrap title={name} sx={{ minWidth: 0 }}>{name}</Typography>
        <AppTrustBadge originator={holder.originator} manifestName={parsedLabel} />
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
        {[name !== label ? label : '', expiryText].filter(Boolean).join(' · ')}
      </Typography>
      {fieldList && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{t('trustx_cert_holder_fields', { fields: fieldList })}</Typography>}
    </Box>
    <Button color="error" onClick={onRevoke} aria-label={t('a11y_chip_revoke', { name })} sx={{ flexShrink: 0, borderRadius: 999 }}>{t('cert_access_list_revoke')}</Button>
  </Stack>
}
