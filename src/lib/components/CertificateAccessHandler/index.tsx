import { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import PermissionSheet, { FieldChips, PermissionActions, PermissionDetails, PermissionNote, VisualSignature, type DetailRow } from '../permissions/PermissionSheet'
import { useAllowAll, useBlockApp, useMoreRequestCount, usePromptDuration } from '../permissions/hooks'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { RegistryDescription, RegistryLabel, useRegistryInfo } from '../permissions/registry'
import { catchPermissionSave } from '../permissions/saveErrors'
import { ApprovalNotes, useSiteHistory } from '../permissions/ApprovalInsights'

type CertificateAccessRequest = {
  requestID: string
  certificateType?: string
  fields?: any
  fieldsArray?: string[]
  verifierPublicKey?: string
  originator: string
  description?: string
  renewal?: boolean
}

/**
 * Certificate access: "Share your details with example.com?" and the fields asked for.
 * "How long?" offers Just this time, Until I lock, For 30 days and Always (the default, what
 * Allow did before; promptDuration.ts). It reveals who you are, so focus starts on "Don't allow".
 * Escape, the close button and dragging the sheet down all count as "deny"; none of them work
 * while an answer is in flight.
 */
const CertificateAccessHandler = () => {
  const { t } = useTranslation()
  const { certificateRequests, advanceCertificateQueue, managers } = useContext(WalletContext)
  const { certificateAccessModalOpen } = useContext(UserContext)
  const moreCount = useMoreRequestCount()
  const blockApp = useBlockApp()
  const lookalikeOf = useSiteLookalike(certificateAccessModalOpen ? certificateRequests[0]?.originator : undefined)
  const duration = usePromptDuration('certificate', certificateRequests[0]?.requestID, !!certificateRequests[0])

  const [granting, setGranting] = useState(false)
  const [denying, setDenying] = useState(false)

  // "Allow all": the same site's other certificate requests, each granted as Allow grants one.
  const { targets, skipping, markGranted, unmark } = useAllowAll(
    certificateRequests as CertificateAccessRequest[],
    (r, active) => r.originator === active.originator,
    advanceCertificateQueue
  )

  // What the registry says about the certificate type on screen: its name, icon, description and field names.
  const registry = useRegistryInfo('certificate', (certificateRequests[0] as CertificateAccessRequest | undefined)?.certificateType)

  // Whether this site has asked or been approved before (counted only while actually shown).
  const { history, approve } = useSiteHistory(
    certificateRequests[0]?.originator,
    certificateAccessModalOpen && !skipping ? certificateRequests[0]?.requestID : undefined
  )

  const handleDeny = async () => {
    if (!certificateRequests.length) return
    const answered = certificateRequests[0].requestID
    try {
      setDenying(true)
      await managers.permissionsManager?.denyPermission(certificateRequests[0].requestID)
      const { originator } = certificateRequests[0] as CertificateAccessRequest
      window.dispatchEvent(new CustomEvent('cert-access-changed', { detail: { op: 'deny', originator } }))
    } catch (error) {
      void catchPermissionSave(Promise.reject(error), 'certificate deny')
    } finally {
      setDenying(false)
      advanceCertificateQueue(answered)
    }
  }

  const handleGrant = async () => {
    if (!certificateRequests.length) return
    const { requestID, originator } = certificateRequests[0] as CertificateAccessRequest
    approve(originator)
    try {
      setGranting(true)
      await managers.permissionsManager?.grantPermission({ requestID, ...duration.argsFor(requestID) })
      duration.commit()
      window.dispatchEvent(new CustomEvent('cert-access-changed', { detail: { op: 'grant', originator } }))
    } catch (error) {
      void catchPermissionSave(Promise.reject(error), 'certificate grant', requestID)
    } finally {
      setGranting(false)
      advanceCertificateQueue(requestID)
    }
  }

  const handleAllowAll = async () => {
    const others = targets.filter(r => r.requestID !== certificateRequests[0]?.requestID)
    markGranted(others.map(r => r.requestID))
    for (const { requestID, originator } of others) {
      approve(originator)
      // the app is answered either way; a lasting choice that can't be saved is kept on this computer
      void catchPermissionSave(managers.permissionsManager?.grantPermission({ requestID, ...duration.argsFor(requestID) }), 'certificate grant', requestID)
        ?.then(() => { window.dispatchEvent(new CustomEvent('cert-access-changed', { detail: { op: 'grant', originator } })) })
    }
    await handleGrant()
  }

  if (!certificateAccessModalOpen || !certificateRequests.length || skipping) return null

  const { requestID, originator, verifierPublicKey, certificateType, fieldsArray, description, renewal } =
    certificateRequests[0] as CertificateAccessRequest
  const site = siteLabel(originator)
  const insecure = isInsecureOrigin(originator)
  const busy = granting || denying

  const details: DetailRow[] = []
  if (certificateType) details.push({ label: t('certificate_chip_certificate'), value: <RegistryLabel info={registry} id={certificateType} /> })
  // The definition's readable field names, where it gives them.
  const fieldLabel = (field: string): string => {
    const friendly = registry?.fields?.[field]?.friendlyName
    return typeof friendly === 'string' && friendly.trim() ? friendly : field
  }
  if (verifierPublicKey) details.push({ label: t('certificate_chip_verifier'), value: verifierPublicKey, mono: true })

  return (
    <PermissionSheet
      open={certificateAccessModalOpen}
      onClose={handleDeny} // Escape, the close button and dragging the sheet down all count as "deny"
      // Not dismissible while an answer is in flight (the buttons are disabled too).
      busy={busy}
      originator={originator || 'unknown'}
      moreCount={moreCount}
      question={t('perm_q_certificate', { site })}
      summaryId="certificate-access-summary"
      scope={duration.scope}
      details={<PermissionDetails key={requestID} rows={details} />}
      actions={
        <PermissionActions
          denyLabel={t('dont_allow')}
          onDeny={handleDeny}
          primaryLabel={insecure || lookalikeOf ? t('perm_allow_anyway') : t('allow')}
          onPrimary={handleGrant}
          requestKey={requestID}
          deliberate={!!lookalikeOf}
          denyAutoFocus
          onBlock={() => void blockApp(originator)}
          site={site}
          disabled={busy}
          primaryBusy={granting}
          busyLabel={t('group_permission_granting_button')}
          allowAll={targets.length > 1 ? { count: targets.length, site, onClick: handleAllowAll } : null}
        />
      }
    >
      <RegistryDescription info={registry} />
      <FieldChips fields={[...new Set((fieldsArray ?? []).map(fieldLabel))]} />
      <ApprovalNotes history={history} />
      {description && <PermissionNote>{t('perm_reason', { reason: description })}</PermissionNote>}
      {renewal && <PermissionNote>{t('perm_renewal')}</PermissionNote>}
      <VisualSignature seed={JSON.stringify(certificateRequests[0])} label={t('certificate_access_visual_signature_tooltip')} />
    </PermissionSheet>
  )
}

export default CertificateAccessHandler
