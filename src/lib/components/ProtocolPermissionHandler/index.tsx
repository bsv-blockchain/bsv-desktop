import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { getWalletService } from '../../hooks/useWalletService'
import PermissionSheet, { PermissionActions, PermissionDetails, PermissionNote, PermissionSummary, type DetailRow } from '../permissions/PermissionSheet'
import { useAllowAll, useBlockApp, useMoreRequestCount, usePromptDuration } from '../permissions/hooks'
import { describeProtocolPrompt } from '../permissions/protocolPrompt'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { RegistryDescription, RegistryLabel, useRegistryInfo } from '../permissions/registry'
import { catchPermissionSave } from '../permissions/saveErrors'
import { ApprovalNotes, useSiteHistory } from '../permissions/ApprovalInsights'
import { specialProtocol, specialProtocolName, specialProtocolNote } from '../permissions/protocolKinds'
import useManifestProtocolDescription from '../../hooks/useManifestProtocolDescription'

/**
 * Protocol access: "Let example.com use your wallet keys?" (a BRC-29 payment key gets its own
 * wording). "How long?" offers Just this time, Until I lock, For 30 days and Always (the default,
 * what Allow did before; promptDuration.ts). A Mandala token sending prompt keeps its own grant,
 * so it has no choice. Transaction labels and data masking (ECPM) get their own question and
 * note (protocolKinds.ts); a protected key is flagged; with no reason from the app, the purpose
 * its manifest gives for the protocol is shown. Escape, the close button and dragging the sheet down all count as "deny".
 */
const ProtocolPermissionHandler = () => {
  const { t } = useTranslation()
  const { protocolRequests, advanceProtocolQueue, managers } = useContext(WalletContext)
  const { protocolAccessModalOpen } = useContext(UserContext)
  const moreCount = useMoreRequestCount()
  const blockApp = useBlockApp()
  const lookalikeOf = useSiteLookalike(protocolAccessModalOpen ? protocolRequests[0]?.originator : undefined)
  const front = protocolRequests[0]
  const duration = usePromptDuration('protocol', front?.requestID, !!front && !front.colorLinkage, false, front?.privileged ? undefined : front?.originator)

  /** Grants one request exactly as the Allow button does. */
  const grantOne = (request: any) => {
    const { requestID, originator, protocolID, protocolSecurityLevel, counterparty, colorLinkage } = request
    approve(originator)
    // A Mandala token sending prompt (D20) grants ephemerally and records a
    // 30-minute linkage grant, so later sends of this app do not prompt. If
    // it is no longer known (double-click, wallet rebuilt) the click still
    // answers this one request, ephemerally.
    const p = colorLinkage
      ? getWalletService().permissionQueue.approveColorLinkage(requestID)
        .catch(() => managers.permissionsManager?.grantPermission({ requestID, ephemeral: true }))
        .catch(() => {})
      : catchPermissionSave(managers.permissionsManager?.grantPermission({ requestID, ...duration.argsFor(requestID) }), 'protocol grant', requestID)
    p?.finally(() => {
      window.dispatchEvent(new CustomEvent('protocol-permissions-changed', {
        detail: {
          op: 'grant',
          originator,
          protocolID,
          protocolSecurityLevel,
          counterparty
        }
      }))
    })
    return p
  }

  // "Allow all" covers the same site's other protocol requests that are granted the plain
  // way: not Mandala token sending (its own linkage grant) and not BRC-29 payment keys,
  // which are always answered one at a time.
  const { targets, skipping, markGranted, unmark } = useAllowAll(
    protocolRequests,
    (r: any, active: any) => r.originator === active.originator && !r.colorLinkage && !describeProtocolPrompt(r.protocolID ?? '', r.counterparty).askEveryTime,
    advanceProtocolQueue
  )

  // What the registry says about the protocol on screen: its name, icon and description.
  const registry = useRegistryInfo('protocol', protocolRequests[0]?.protocolID, protocolRequests[0]?.protocolSecurityLevel)
  // With no reason from the app, the purpose its manifest gives for this protocol.
  const manifestReason = useManifestProtocolDescription(
    protocolAccessModalOpen ? front?.originator : undefined,
    front && !front.description && !front.colorLinkage ? String(front.protocolID ?? '') : undefined
  )

  // Whether this site has asked or been approved before (counted only while actually shown).
  const { history, approve } = useSiteHistory(
    protocolRequests[0]?.originator,
    protocolAccessModalOpen && !skipping ? protocolRequests[0]?.requestID : undefined
  )

  // Handle denying the top request in the queue
  const handleDeny = () => {
    if (protocolRequests.length > 0) {
      const { requestID, originator, protocolID, protocolSecurityLevel, counterparty } = protocolRequests[0]
      const p = catchPermissionSave(managers.permissionsManager?.denyPermission(requestID), 'protocol deny')
      p?.finally(() => {
        window.dispatchEvent(new CustomEvent('protocol-permissions-changed', {
          detail: {
            op: 'deny',
            originator,
            protocolID,
            protocolSecurityLevel,
            counterparty
          }
        }))
      })
    }
    advanceProtocolQueue(protocolRequests[0]?.requestID)
  }

  // Handle granting the top request in the queue
  const handleGrant = () => {
    if (protocolRequests.length > 0) {
      grantOne(protocolRequests[0])
      if (!protocolRequests[0].colorLinkage) duration.commit()
    }
    advanceProtocolQueue(protocolRequests[0]?.requestID)
  }

  const handleAllowAll = () => {
    const others = targets.filter(r => r.requestID !== protocolRequests[0]?.requestID)
    markGranted(others.map(r => r.requestID))
    for (const r of others) {
      grantOne(r)?.catch(error => {
        console.error('Error granting protocol permission:', error)
        unmark(r.requestID)
      })
    }
    handleGrant()
  }

  if (!protocolAccessModalOpen || !protocolRequests.length || skipping) return null
  const currentPerm = protocolRequests[0]
  const site = siteLabel(currentPerm.originator)
  const insecure = isInsecureOrigin(currentPerm.originator)
  const prompt = describeProtocolPrompt(currentPerm.protocolID ?? '', currentPerm.counterparty)
  const type = currentPerm.type || 'protocol'
  // A payment key signature or identity lookup starts on "Don't allow"; other key use on Allow.
  const risky = !!prompt.askEveryTime || type === 'identity'

  const level = currentPerm.protocolSecurityLevel
  const special = currentPerm.actionLabel
    ? { kind: 'label' as const, operation: currentPerm.actionLabel.operation, label: currentPerm.actionLabel.label }
    : specialProtocol(currentPerm.protocolID, level)
  const specialNote = special?.kind === 'label'
    ? t(`perm_label_${special.operation}_note`, { label: special.label })
    : specialProtocolNote(t, currentPerm.protocolID, level)

  const question = currentPerm.colorLinkage
    ? t('perm_q_tokens', { site })
    : special?.kind === 'ecpm' ? t('perm_q_ecpm', { site })
      : special?.kind === 'label' ? t(special.operation === 'list' ? 'perm_q_label_list' : 'perm_q_label_apply', { site, label: special.label })
        : prompt.askEveryTime ? t('perm_q_sign', { site })
          // What the key is for, when the wallet says: signing or encrypting; else the general question.
          : currentPerm.usageType === 'signing' ? t('perm_q_protocol_sign', { site })
            : currentPerm.usageType === 'encrypting' ? t('perm_q_protocol_encrypt', { site })
              : currentPerm.usageType === 'linkageRevelation' ? t('perm_q_protocol_linkage', { site })
              : t('perm_q_protocol', { site })

  // What the wallet itself says about the request.
  const walletNote = specialNote ?? (prompt.description
    ? `${site} ${prompt.description}`
    : type === 'identity' ? t('protocol_access_identity_description')
      : type === 'basket' ? t('protocol_access_basket_description')
        : undefined)

  const scopeText = (level: number) =>
    level === 2 ? t('proto_chip_scope_app_and_counterparty')
      : level === 1 ? t('proto_chip_scope_app_only')
        : level === 0 ? t('proto_chip_scope_general')
          : t('proto_chip_scope_unknown')

  const details: DetailRow[] = [
    { label: t('proto_chip_protocol'), value: <RegistryLabel info={registry} id={String(currentPerm.protocolID ?? '')} fallbackName={specialProtocolName(t, currentPerm.protocolID, level) ?? prompt.protocolLabel} /> },
    { label: t('proto_chip_scope'), value: scopeText(currentPerm.protocolSecurityLevel) },
  ]
  if (currentPerm.counterparty) {
    details.push({ label: t('counterparty_label'), value: prompt.counterpartyLabel ?? currentPerm.counterparty, mono: !prompt.counterpartyLabel })
  }

  return (
    <PermissionSheet
      open={protocolAccessModalOpen}
      onClose={handleDeny} // Escape, the close button and dragging the sheet down all count as "deny"
      originator={currentPerm.originator || 'unknown'}
      moreCount={moreCount}
      question={question}
      summaryId="protocol-access-summary"
      scope={duration.scope}
      details={<PermissionDetails key={currentPerm.requestID} rows={details} />}
      actions={
        <PermissionActions
          denyLabel={t('dont_allow')}
          onDeny={handleDeny}
          primaryLabel={insecure || lookalikeOf ? t('perm_allow_anyway') : t('allow')}
          onPrimary={handleGrant}
          requestKey={currentPerm.requestID}
          deliberate={!!lookalikeOf}
          denyAutoFocus={risky}
          primaryAutoFocus={!risky}
          onBlock={() => void blockApp(currentPerm.originator)}
          site={site}
          allowAll={targets.length > 1 ? { count: targets.length, site, onClick: handleAllowAll } : null}
        />
      }
    >
      {currentPerm.colorLinkage && <PermissionNote strong>Mandala token sending</PermissionNote>}
      {currentPerm.privileged && <PermissionNote strong>{t('perm_privileged_note')}</PermissionNote>}
      <RegistryDescription info={registry} />
      {/* What it does and the app's reason, in one card. A Mandala token sending prompt carries the wallet's own description instead. */}
      <PermissionSummary reason={currentPerm.colorLinkage ? undefined : (currentPerm.description || manifestReason || undefined)}>{walletNote}</PermissionSummary>
      {currentPerm.colorLinkage && currentPerm.description && <PermissionNote>{currentPerm.description}</PermissionNote>}
      <ApprovalNotes history={history} />
      {currentPerm.renewal && <PermissionNote>{t('perm_renewal')}</PermissionNote>}
    </PermissionSheet>
  )
}

export default ProtocolPermissionHandler
