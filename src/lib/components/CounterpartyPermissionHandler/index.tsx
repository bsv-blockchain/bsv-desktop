import { useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Typography } from '@mui/material'
import CounterpartyChip from '../CounterpartyChip'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { displayProtocols } from './protocols'
import PermissionSheet, { GroupList, PermissionActions, PermissionNote } from '../permissions/PermissionSheet'
import { useBlockApp, useMoreRequestCount, usePromptDuration } from '../permissions/hooks'
import { expiryFor } from '../permissions/promptDuration'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { KeyOutlineIcon } from '../icons'
import { ResolvedDetails, ResolvedProtocolIcon, ResolvedProtocolName } from '../permissions/registry'
import { ApprovalNotes, useSiteHistory } from '../permissions/ApprovalInsights'

/**
 * Counterparty permissions: "Let example.com use your wallet keys?" with one named
 * counterparty, and the protocols it asks for. "How long?" offers For 30 days and Always (the
 * default, no expiry, as before): the toolbox has no one-time form of this grant
 * (promptDuration.ts). Escape, the close button and dragging the sheet down all count as "deny".
 */
const CounterpartyPermissionHandler = () => {
  const {
    counterpartyPermissionRequests,
    advanceCounterpartyPermissionQueue,
    managers,
    startPactCooldownForCounterparty
  } = useContext(WalletContext)

  const { counterpartyPermissionModalOpen } = useContext(UserContext)
  const { t } = useTranslation()
  const moreCount = useMoreRequestCount()

  const currentRequest = counterpartyPermissionRequests[0]
  const blockApp = useBlockApp()
  const lookalikeOf = useSiteLookalike(counterpartyPermissionModalOpen ? currentRequest?.originator : undefined)
  const duration = usePromptDuration('counterparty', currentRequest?.requestID, !!currentRequest)

  // Whether this site has asked or been approved before (counted only while actually shown).
  const { history, approve } = useSiteHistory(
    currentRequest?.originator,
    counterpartyPermissionModalOpen ? currentRequest?.requestID : undefined
  )

  const protocols = useMemo(() => {
    return currentRequest?.permissions?.protocols || []
  }, [currentRequest])

  const handleDeny = async () => {
    if (currentRequest?.originator && currentRequest?.counterparty) {
      startPactCooldownForCounterparty(currentRequest.originator, currentRequest.counterparty)
    }

    if (currentRequest?.requestID) {
      try {
        if (currentRequest.requestID.startsWith('group-peer:')) {
          await (managers.permissionsManager as any)?.dismissGroupedPermission?.(currentRequest.requestID)
        } else {
          await (managers.permissionsManager as any)?.grantCounterpartyPermission?.({
            requestID: currentRequest.requestID,
            granted: { protocols: [] },
            expiry: 0
          })
        }
      } catch (e) {
        console.error('Error dismissing counterparty permission request:', e)
      }
    }

    advanceCounterpartyPermissionQueue(currentRequest?.requestID)
  }

  const handleGrant = async () => {
    if (currentRequest?.requestID) {
      approve(currentRequest.originator)
      const expiry = expiryFor(duration.duration)
      try {
        if (currentRequest.requestID.startsWith('group-peer:')) {
          await (managers.permissionsManager as any)?.grantGroupedPermission?.({
            requestID: currentRequest.requestID,
            granted: {
              protocolPermissions: protocols.map(p => ({
                protocolID: p.protocolID,
                counterparty: currentRequest.counterparty,
                description: p.description
              }))
            },
            expiry
          })
        } else {
          await (managers.permissionsManager as any)?.grantCounterpartyPermission?.({
            requestID: currentRequest.requestID,
            granted: { protocols },
            expiry
          })
        }
        duration.commit()

        try {
          const normOriginator = currentRequest.originator ? currentRequest.originator.replace(/^https?:\/\//, '') : currentRequest.originator
          window.dispatchEvent(new CustomEvent('protocol-permissions-changed', {
            detail: {
              op: 'grant-counterparty',
              originator: normOriginator,
              counterparty: currentRequest.counterparty
            }
          }))
        } catch {
        }
      } catch (e) {
        console.error('Error granting counterparty permission request:', e)
      }
    }

    advanceCounterpartyPermissionQueue(currentRequest?.requestID)
  }

  if (!counterpartyPermissionModalOpen || !currentRequest) return null

  const site = siteLabel(currentRequest.originator)
  const insecure = isInsecureOrigin(currentRequest.originator)

  return (
    <PermissionSheet
      open={counterpartyPermissionModalOpen}
      onClose={handleDeny} // Escape, the close button and dragging the sheet down all count as "deny"
      originator={currentRequest.originator || 'unknown'}
      moreCount={moreCount}
      question={t('perm_q_protocol', { site })}
      summaryId='counterparty-permission-summary'
      scope={duration.scope}
      actions={
        <PermissionActions
          denyLabel={t('dont_allow')}
          onDeny={handleDeny}
          primaryLabel={insecure || lookalikeOf ? t('perm_allow_anyway') : t('allow')}
          onPrimary={handleGrant}
          requestKey={currentRequest.requestID}
          deliberate={!!lookalikeOf}
          primaryAutoFocus
          onBlock={() => void blockApp(currentRequest.originator)}
          site={site}
        />
      }
    >
      <PermissionNote>This app wants to interact with a specific counterparty.</PermissionNote>
      <Box sx={{ my: 1 }}>
        <CounterpartyChip
          counterparty={currentRequest.counterparty}
          label={currentRequest.counterpartyLabel || 'Counterparty'}
          clickable={false}
          canRevoke={false}
        />
      </Box>
      <ApprovalNotes history={history} />

      {protocols.length > 0 && (
        <>
          <Typography variant='subtitle2' component='h3' sx={{ mt: 1, mb: 1 }}>
            Requested protocol permissions
          </Typography>
          {/* Each protocol by its registry name and icon; it opens to the registry description, the
              manifest reason (with the same label as GroupPermissionHandler) and the raw protocol name. */}
          <GroupList key={currentRequest.requestID} rows={displayProtocols(protocols).map((p, i) => ({
            key: `${i}`,
            icon: <ResolvedProtocolIcon id={p.protocolName} level={p.securityLevel} fallback={<KeyOutlineIcon />} />,
            label: <ResolvedProtocolName id={p.protocolName} level={p.securityLevel} />,
            content: (
              <ResolvedDetails kind='protocol' id={p.protocolName} level={p.securityLevel}>
                {p.description && (
                  <Typography variant='caption' component='p' color='text.secondary' sx={{ mt: 0.5 }}>
                    <Typography component='span' variant='caption' sx={{ fontWeight: 600 }}>{t('group_protocol_reason_label')}</Typography>{p.description}
                  </Typography>
                )}
              </ResolvedDetails>
            )
          }))} />
        </>
      )}
    </PermissionSheet>
  )
}

export default CounterpartyPermissionHandler
