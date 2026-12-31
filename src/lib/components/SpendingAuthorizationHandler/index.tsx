import { useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext.js'
import { UserContext } from '../../UserContext.js'
import PermissionSheet, { AmountBlock, PermissionActions, PermissionNote, SpendContextBlock } from '../permissions/PermissionSheet'
import { useAmountFormat, useBlockApp, useMoreRequestCount, useSpendContext } from '../permissions/hooks'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { scopeFor } from '../permissions/queueChoice'
import { catchPermissionSave } from '../permissions/saveErrors'
import { ApprovalNotes, PaymentOutcome, useSiteHistory } from '../permissions/ApprovalInsights'
import WhereItGoes from './WhereItGoes'
import { hasReservedInputs, LIMIT_REQUEST_DESCRIPTIONS, limitRequestKind } from './spendingBreakdown'
import { isNativeTtnSpend } from '../../../../integrations/color-ttn/bridge'
import { usePaymentAuth } from '../paymentAuth/usePaymentAuth'

type Scope = 'once' | 'monthly'

/**
 * A payment, or a monthly spending limit to set or raise.
 *
 * A payment asks "Pay example.com?" with the amount, where it leaves the wallet, and how long
 * the answer applies: "Just this payment" (the default, an ephemeral grant, as before) or "Up
 * to X a month" (a persistent grant of that amount, the grant a limit request already makes).
 * A limit request is persistent only, so it has no scope choice.
 *
 * Answered with its own buttons or the keyboard: Escape denies, ⌘↵ / Ctrl+↵ pays (shown on the
 * buttons). There is no close button, and the scrim and the handle do nothing, so a stray click
 * outside never answers it. Focus starts on "Don't allow", never on the pay button.
 */
const SpendingAuthorizationHandler: React.FC = () => {
  const { t } = useTranslation()
  const {
    managers, spendingRequests, advanceSpendingQueue, chain
  } = useContext(WalletContext)

  const { spendingAuthorizationModalOpen } = useContext(UserContext)
  const moreCount = useMoreRequestCount()
  const amounts = useAmountFormat()
  const blockApp = useBlockApp()
  // Touch ID for payments: approving at or over the chosen amount asks first; cancel keeps the prompt.
  const payAuth = usePaymentAuth()
  const queue = useRef(spendingRequests)
  queue.current = spendingRequests

  const currentPerm = spendingRequests[0]
  // The site's address imitates a known one: "Pay X anyway", and only by a click.
  const lookalikeOf = useSiteLookalike(spendingAuthorizationModalOpen ? currentPerm?.originator : undefined)
  const limitKind = limitRequestKind(currentPerm?.description, currentPerm?.lineItems)
  const isSpendingLimitIncrease = limitKind === 'increase'
  const isCreateSpendingLimit = limitKind === 'create'
  const isPayment = !!currentPerm && !limitKind
  const trial = isNativeTtnSpend(chain, currentPerm)

  // Each request starts on "Just this payment", today's answer. The choice is kept with the
  // request it was made for, so a "monthly" picked for one payment never carries over to the
  // next one (not even for the render before an effect could reset it).
  const [chosen, setChosen] = useState<{ requestID?: string; scope: Scope }>({ scope: 'once' })
  const scope: Scope = scopeFor(chosen, currentPerm?.requestID, 'once')
  const setScope = (next: Scope) => setChosen({ requestID: currentPerm?.requestID, scope: next })

  // Funded actions have already reserved inputs before this prompt appears.
  const estimateBalance = !trial && isPayment && !hasReservedInputs(currentPerm?.lineItems)
  const spendContext = useSpendContext(currentPerm?.originator, currentPerm?.requestID, {
    balance: estimateBalance,
    allowance: !trial && (isPayment || isSpendingLimitIncrease),
  })

  // Whether this site has asked or been approved before, and how its payments compare.
  const { history, approve } = useSiteHistory(
    currentPerm?.originator,
    spendingAuthorizationModalOpen ? currentPerm?.requestID : undefined
  )

  const handleCancel = () => {
    if (spendingRequests.length > 0) {
      void catchPermissionSave(managers.permissionsManager!.denyPermission(spendingRequests[0].requestID), 'spending deny')
    }
    advanceSpendingQueue(spendingRequests[0]?.requestID)
  }

  const handleGrant = async ({ singular = true, amount }: { singular?: boolean, amount?: number }) => {
    if (spendingRequests.length > 0) {
      // A payment counts as a spend of its amount; a monthly limit is a ceiling, not a spend.
      approve(spendingRequests[0].originator, isPayment ? spendingRequests[0].authorizationAmount : undefined)
      void catchPermissionSave(managers.permissionsManager!.grantPermission({
        requestID: spendingRequests[0].requestID,
        ephemeral: singular,
        amount
      }), 'spending grant')
    }
    advanceSpendingQueue(spendingRequests[0]?.requestID)
  }

  if (spendingRequests.length === 0) {
    return null
  }

  const site = siteLabel(currentPerm.originator)
  const insecure = isInsecureOrigin(currentPerm.originator)
  const amount: number = currentPerm.authorizationAmount
  const limitRequest = isSpendingLimitIncrease || isCreateSpendingLimit
  const unit = (n: number) => n === 1 ? 'TTN sat' : 'TTN sats'
  const formatSats = (n: number) => trial ? n.toLocaleString() + ' ' + unit(n) : amounts.text(n)
  const amountText = trial ? formatSats(amount) : amounts.text(amount, { fiatInteger: limitRequest })

  const question = trial ? 'Allow this test transfer cost?' : isSpendingLimitIncrease ? t('spending_limit_increase_title')
    : isCreateSpendingLimit ? t('spending_limit_set_title')
      : t('perm_q_pay', { site })

  const primaryLabel = trial ? (lookalikeOf ? t('perm_allow_anyway') : 'Allow once') : isSpendingLimitIncrease ? t('spending_approve_increase_button')
    : isCreateSpendingLimit ? t('spending_set_limit_button')
      : insecure || lookalikeOf ? t('perm_pay_anyway', { amount: amountText }) : t('perm_pay', { amount: amountText })

  const grant = !trial && (limitRequest || scope === 'monthly')
    ? () => handleGrant({ singular: false, amount: currentPerm.authorizationAmount })
    : () => handleGrant({ singular: true })
  const onPrimary = async () => {
    const requestID = currentPerm.requestID
    if (!(await payAuth.confirm({ satoshis: currentPerm.authorizationAmount, originator: currentPerm.originator, ...(trial ? { ttnTransfer: true } : {}) }))) return
    // Answered (or replaced) while the check was open: nothing more to do.
    if (queue.current[0]?.requestID !== requestID) return
    await grant()
  }

  return (
    <PermissionSheet<Scope>
      open={spendingAuthorizationModalOpen}
      // Escape denies; the scrim, the handle and a close button would not (there is none).
      onClose={handleCancel}
      escapeOnly
      originator={currentPerm.originator}
      moreCount={moreCount}
      question={question}
      // Announce who is asking and how much when the prompt opens (WCAG 1.3.1, 4.1.2).
      summaryId="spending-request-summary"
      scope={isPayment && !trial ? {
        value: scope,
        onChange: setScope,
        options: [
          { key: 'once', label: t('perm_scope_once_payment') },
          { key: 'monthly', label: t('perm_scope_monthly', { amount: amountText }) },
        ],
      } : null}
      // Where the money goes: the app's outputs, its own coins and the network fee (no addresses:
      // the request carries descriptions and amounts only). Outside the summary, so opening the
      // prompt doesn't read the whole list.
      showDetailsInPanel
      details={isPayment ? (
        <WhereItGoes key={currentPerm.requestID} lineItems={currentPerm.lineItems} total={amount} format={formatSats} ttnTransfer={trial} />
      ) : null}
      actions={
        <PermissionActions
          denyLabel={trial ? t('spending_cancel_button') : t('dont_allow')}
          hideKeyHints={trial}
          onDeny={handleCancel}
          primaryLabel={primaryLabel}
          compactPrimaryLabel={trial || limitRequest ? undefined : insecure || lookalikeOf ? t('perm_pay_anyway_short') : t('perm_pay_short')}
          onPrimary={onPrimary}
          requestKey={currentPerm.requestID}
          denyAutoFocus
          deliberate={!!lookalikeOf}
          onBlock={() => void blockApp(currentPerm.originator)}
          site={site}
        />
      }
    >
      {isSpendingLimitIncrease && <PermissionNote>{t('spending_limit_increase_text')}</PermissionNote>}
      {isCreateSpendingLimit && <PermissionNote>{t('spending_limit_create_text')}</PermissionNote>}
      <AmountBlock
        parts={trial ? { value: amount.toLocaleString(), unit: unit(amount) } : amounts.parts(amount, { fiatInteger: limitRequest })}
        suffix={limitRequest ? t('spending_limit_monthly_suffix') : undefined}
        secondary={trial ? undefined : amounts.secondary(amount) || undefined}
      />
      {/* What will happen: the amount paid and the balance it leaves (the balance line only once it loads). */}
      {trial && <PermissionNote>Test funds only. Next, review the units and recipient before sending.</PermissionNote>}
      {!trial && isPayment && <PaymentOutcome amount={amount} balance={estimateBalance ? spendContext?.balance : null} />}
      {/* The site's monthly limit, when it has one; the balance is in the outcome above. */}
      {!trial && <SpendContextBlock context={spendContext} format={formatSats} />}
      {!trial && <ApprovalNotes history={history} spend={isPayment ? amount : undefined} />}
      {isCreateSpendingLimit && <PermissionNote>{t('spending_limit_create_note')}</PermissionNote>}
      {!trial && isPayment && currentPerm.description && !LIMIT_REQUEST_DESCRIPTIONS.includes(currentPerm.description) && <PermissionNote>{t('perm_reason', { reason: currentPerm.description })}</PermissionNote>}
      {currentPerm.renewal && <PermissionNote>{t('perm_renewal')}</PermissionNote>}
      {payAuth.sheet}
    </PermissionSheet>
  )
}

export default SpendingAuthorizationHandler
