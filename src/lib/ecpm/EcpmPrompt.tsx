/**
 * Card and data masking (ECPM, @bsv/ecpm-permission-module) on a protected key, or with no
 * permissions manager: the requests the module asks about itself (ecpmSession.ts). Ordinary
 * masking requests go through the wallet's protocol prompt (ProtocolPermissionHandler) instead.
 *
 * The same sheet as every other prompt: the app, one question, what it means, the choice
 * ("Just this time", or 5 minutes without a permissions manager) and technical details.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import PermissionSheet, { PermissionActions, PermissionDetails, PermissionNote, type DetailRow } from '../components/permissions/PermissionSheet'
import { siteLabel } from '../components/permissions/site'
import useManifestProtocolDescription from '../hooks/useManifestProtocolDescription'
import { EcpmSession } from './ecpmSession'

export function EcpmPrompt ({ session, onFocusRequested }: { session: EcpmSession; onFocusRequested?: () => Promise<void> }) {
  const { t } = useTranslation()
  const pending = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot)
  const request = pending?.request
  const once = pending?.durationMs === 0
  const reason = useManifestProtocolDescription(request?.originator, request?.logicalProtocolID)

  useEffect(() => {
    if (pending && onFocusRequested) void onFocusRequested().catch(() => pending.answer(false))
  }, [pending, onFocusRequested])

  if (!pending || !request) return null
  const site = siteLabel(request.originator)
  const counterparty = request.securityLevel === 1
    ? t('ecpm_scope_everyone')
    : request.counterparty === 'self' ? t('ecpm_scope_self')
      : request.counterparty === 'anyone' ? t('ecpm_scope_anyone')
        : request.counterparty
  const rows: DetailRow[] = [
    { label: t('proto_chip_protocol'), value: `${request.logicalProtocolID} (${request.securityLevel})` },
    { label: t('counterparty_label'), value: counterparty, mono: !['self', 'anyone'].includes(request.counterparty) && request.securityLevel !== 1 },
    { label: t('ecpm_detail_operation'), value: request.operation, mono: true },
    { label: t('ecpm_detail_key'), value: request.keyID, mono: true },
    { label: t('ecpm_detail_point'), value: request.point, mono: true },
  ]

  return (
    <PermissionSheet
      open
      onClose={() => pending.answer(false)}
      originator={request.originator || 'unknown'}
      question={t('perm_q_ecpm', { site })}
      summaryId="ecpm-consent-summary"
      details={<PermissionDetails rows={rows} />}
      actions={
        <PermissionActions
          denyLabel={t('dont_allow')}
          onDeny={() => pending.answer(false)}
          primaryLabel={once ? t('ecpm_allow_once') : t('ecpm_allow_5_min')}
          compactPrimaryLabel={once ? t('ecpm_allow_once') : t('ecpm_allow_5_min_short')}
          onPrimary={() => pending.answer(true)}
          requestKey={`${request.originator}|${request.logicalProtocolID}|${request.point}`}
          denyAutoFocus={!!request.privileged}
          primaryAutoFocus={!request.privileged}
        />
      }
    >
      <PermissionNote>{t('perm_ecpm_note')}</PermissionNote>
      {request.privileged && <PermissionNote strong>{t('perm_privileged_note')}</PermissionNote>}
      {request.privileged && request.privilegedReason && <PermissionNote>{t('perm_reason', { reason: request.privilegedReason })}</PermissionNote>}
      {reason && <PermissionNote>{t('perm_reason', { reason })}</PermissionNote>}
      <PermissionNote>{once ? t('ecpm_once_note') : t('ecpm_5_min_note')}</PermissionNote>
    </PermissionSheet>
  )
}
