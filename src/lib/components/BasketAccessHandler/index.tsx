import { useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import PermissionSheet, { PermissionActions, PermissionDetails, PermissionNote, VisualSignature } from '../permissions/PermissionSheet'
import { useAllowAll, useBlockApp, useMoreRequestCount, usePromptDuration } from '../permissions/hooks'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { RegistryDescription, RegistryLabel, useRegistryInfo } from '../permissions/registry'
import { catchPermissionSave } from '../permissions/saveErrors'
import { ApprovalNotes, useSiteHistory } from '../permissions/ApprovalInsights'

/**
 * Basket access: "Let example.com keep items in your wallet?". "How long?" offers Just this
 * time, Until I lock, For 30 days and Always (the default, what Allow did before;
 * promptDuration.ts). Escape, the close button and dragging the sheet down all count as "deny".
 */
const BasketAccessHandler = () => {
    const { t } = useTranslation()
    const { basketRequests, advanceBasketQueue, managers } = useContext(WalletContext)
    const { basketAccessModalOpen } = useContext(UserContext)
    const moreCount = useMoreRequestCount()
    const blockApp = useBlockApp()
    const lookalikeOf = useSiteLookalike(basketAccessModalOpen ? basketRequests[0]?.originator : undefined)
    const duration = usePromptDuration('basket', basketRequests[0]?.requestID, !!basketRequests[0])

    // "Allow all": the same site's other basket requests, each granted as Allow grants one.
    const { targets, skipping, markGranted, unmark } = useAllowAll(
        basketRequests,
        (r: any, active: any) => r.originator === active.originator,
        advanceBasketQueue
    )

    // What the registry says about the basket on screen: its name, icon and description.
    const registry = useRegistryInfo('basket', basketRequests[0]?.basket)

    // Whether this site has asked or been approved before (counted only while actually shown).
    const { history, approve } = useSiteHistory(
        basketRequests[0]?.originator,
        basketAccessModalOpen && !skipping ? basketRequests[0]?.requestID : undefined
    )

    // Handle denying the top request in the queue
    const handleDeny = async () => {
        if (basketRequests.length > 0) {
            void catchPermissionSave(managers.permissionsManager?.denyPermission(basketRequests[0].requestID), 'basket deny')
        }
        advanceBasketQueue(basketRequests[0]?.requestID)
    }

    // Handle granting the top request in the queue
    const handleGrant = async () => {
        if (basketRequests.length > 0) {
            approve(basketRequests[0].originator)
            void catchPermissionSave(managers.permissionsManager?.grantPermission({
                requestID: basketRequests[0].requestID,
                ...duration.argsFor(basketRequests[0].requestID)
            }), 'basket grant', basketRequests[0].requestID)
            duration.commit()
        }
        advanceBasketQueue(basketRequests[0]?.requestID)
    }

    const handleAllowAll = () => {
        const others = targets.filter(r => r.requestID !== basketRequests[0]?.requestID)
        markGranted(others.map(r => r.requestID))
        for (const r of others) {
            approve(r.originator)
            // the app is answered either way; a lasting choice that can't be saved is kept on this computer
            void catchPermissionSave(managers.permissionsManager?.grantPermission({ requestID: r.requestID, ...duration.argsFor(r.requestID) }), 'basket grant', r.requestID)
        }
        void handleGrant()
    }

    if (!basketAccessModalOpen || !basketRequests.length || skipping) return null

    const { basket, originator, reason, renewal, requestID } = basketRequests[0]
    const site = siteLabel(originator)
    const insecure = isInsecureOrigin(originator)

    return (
        <PermissionSheet
            open={basketAccessModalOpen}
            onClose={handleDeny} // Escape, the close button and dragging the sheet down all count as "deny"
            originator={originator || 'unknown'}
            moreCount={moreCount}
            question={t('perm_q_basket', { site })}
            summaryId="basket-access-summary"
            scope={duration.scope}
            details={<PermissionDetails key={requestID} rows={basket ? [{ label: t('basket_chip_label'), value: <RegistryLabel info={registry} id={basket} /> }] : []} />}
            actions={
                <PermissionActions
                    denyLabel={t('dont_allow')}
                    onDeny={handleDeny}
                    primaryLabel={insecure || lookalikeOf ? t('perm_allow_anyway') : t('allow')}
                    onPrimary={handleGrant}
                    requestKey={requestID}
                    deliberate={!!lookalikeOf}
                    primaryAutoFocus
                    onBlock={() => void blockApp(originator)}
                    site={site}
                    allowAll={targets.length > 1 ? { count: targets.length, site, onClick: handleAllowAll } : null}
                />
            }
        >
            <RegistryDescription info={registry} />
            <ApprovalNotes history={history} />
            {reason && <PermissionNote>{t('perm_reason', { reason })}</PermissionNote>}
            {renewal && <PermissionNote>{t('perm_renewal')}</PermissionNote>}
            <VisualSignature seed={JSON.stringify(basketRequests[0])} label={t('basket_access_visual_signature_tooltip')} />
        </PermissionSheet>
    )
}

export default BasketAccessHandler
