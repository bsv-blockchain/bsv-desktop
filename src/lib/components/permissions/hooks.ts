/**
 * Data the permission prompts share: amounts as the user's chosen unit, where a payment
 * leaves the wallet, "+N more", and answering several queued requests at once.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { getWalletService } from '../../hooks/useWalletService'
import { toast } from '../../utils/toast'
import { ExchangeRateContext } from '../AmountDisplay/ExchangeRateContextProvider'
import { formatSatoshis, formatSatoshisAsFiat } from '../AmountDisplay/amountFormatHelpers'
import { loadAccountBalance } from '../../utils/loadAccountBalance'
import { spendingProgress } from '../../utils/spendingProgress'
import { allowAllTargets, forgetUnqueued } from './queueChoice'
import { scopeFor } from './queueChoice'
import { blockAppNow, currentBlockScope, unblockAppNow } from './blockedApps'
import { DURATION_LABEL_KEYS, durationsFor, grantArgs, isEphemeral, readDuration, writeDuration, type Duration, type PromptKind } from './promptDuration'
import { sessionGrants } from './sessionGrants'
import { isInsecureOrigin, siteLabel } from './site'
import { siteTrust } from './siteTrust'
import { useSiteLookalike } from './LookalikeSiteWarning'

const FIAT = ['USD', 'EUR', 'GBP']

export type AmountParts = { value: string; unit: string }

/**
 * Amounts in the unit the user picked in Settings (as AmountDisplay shows them), split into
 * figure and unit so the figure can be set larger, plus the same amount in the other unit.
 */
export function useAmountFormat () {
  const { settings } = useContext(WalletContext)
  const { satoshisPerUSD, eurPerUSD, gbpPerUSD } = useContext<any>(ExchangeRateContext)
  const currency = (settings?.currency || '').toString().toUpperCase()
  const fiat = FIAT.includes(currency)

  const sats = useCallback((amount: number): AmountParts => {
    const text = formatSatoshis(amount, false, true, null, fiat || !currency ? 'SATS' : currency)
    const space = text.lastIndexOf(' ')
    return space > 0 ? { value: text.slice(0, space), unit: text.slice(space + 1) } : { value: text, unit: '' }
  }, [currency, fiat])

  const money = useCallback((amount: number, code: string, integer = false): string => {
    if (!satoshisPerUSD) return ''
    const text = formatSatoshisAsFiat(amount, satoshisPerUSD, null, code, eurPerUSD, gbpPerUSD, integer)
    return text && text !== '...' ? text : ''
  }, [satoshisPerUSD, eurPerUSD, gbpPerUSD])

  /** the amount in the user's unit; fiat falls back to sats until a rate is known */
  const parts = useCallback((amount: number, opts: { fiatInteger?: boolean } = {}): AmountParts => {
    if (fiat) {
      const text = money(amount, currency, opts.fiatInteger)
      if (text) return { value: text, unit: '' }
    }
    return sats(amount)
  }, [fiat, currency, money, sats])

  const text = useCallback((amount: number, opts: { fiatInteger?: boolean } = {}): string => {
    const p = parts(amount, opts)
    return p.unit ? `${p.value} ${p.unit}` : p.value
  }, [parts])

  /** the same amount in the other unit: sats when showing money, money when showing sats */
  const secondary = useCallback((amount: number): string => {
    if (fiat && money(amount, currency)) {
      const s = sats(amount)
      return `${s.value} ${s.unit}`.trim()
    }
    return fiat ? '' : money(amount, 'USD')
  }, [fiat, currency, money, sats])

  /** the amount in money: the chosen currency when it's money, else US dollars ('' until a rate is known) */
  const fiatValue = useCallback((amount: number): string => money(amount, fiat ? currency : 'USD'), [fiat, currency, money])

  return { parts, text, secondary, fiatValue }
}

export type SpendContext = {
  balance: number | null
  limit: number | null
  spent: number | null
  percent: number | null
}

/**
 * Where a payment leaves the user: the wallet balance (the wallet-balance special op, one
 * cheap storage query) and, when the site already holds a monthly spending authorization,
 * its limit and what it has spent this month (the queries the app's spending settings use).
 * Anything that fails to load is left out rather than guessed.
 */
export function useSpendContext (
  originator: string | undefined,
  requestID: string | undefined,
  want: { balance: boolean; allowance: boolean }
): SpendContext | null {
  const { managers, adminOriginator } = useContext(WalletContext)
  const [context, setContext] = useState<SpendContext | null>(null)
  const { balance: wantBalance, allowance: wantAllowance } = want

  useEffect(() => {
    setContext(null)
    const pm = managers.permissionsManager
    if (!requestID || !pm || (!wantBalance && !wantAllowance)) return
    let cancelled = false
    ;(async () => {
      let balance: number | null = null
      let limit: number | null = null
      let spent: number | null = null
      let percent: number | null = null
      if (wantBalance) {
        try {
          const total = await loadAccountBalance(pm, adminOriginator)
          if (Number.isFinite(total)) balance = total
        } catch { /* left out */ }
      }
      if (wantAllowance && originator) {
        try {
          const auths = await pm.listSpendingAuthorizations({ originator })
          const auth = auths?.[0]
          const spentSince = auth && Number.isFinite(auth.authorizedAmount) ? await pm.querySpentSince(auth) : undefined
          // Only a usable total: a missing or non-numeric answer would show "NaN" in the meter.
          if (typeof spentSince === 'number' && Number.isFinite(spentSince)) {
            const progress = spendingProgress(spentSince, auth.authorizedAmount)
            limit = auth.authorizedAmount
            spent = progress.spent
            percent = progress.percent
          }
        } catch { /* left out */ }
      }
      if (!cancelled) setContext({ balance, limit, spent, percent })
    })()
    return () => { cancelled = true }
  }, [requestID, originator, wantBalance, wantAllowance, managers.permissionsManager, adminOriginator])

  return context
}

/** How many permission requests are waiting besides the one on screen ("+N more"). */
export function useMoreRequestCount (): number {
  const {
    protocolRequests, basketRequests, certificateRequests, spendingRequests,
    groupPermissionRequests, counterpartyPermissionRequests
  } = useContext(WalletContext)
  const total =
    (protocolRequests?.length ?? 0) + (basketRequests?.length ?? 0) + (certificateRequests?.length ?? 0) +
    (spendingRequests?.length ?? 0) + (groupPermissionRequests?.length ?? 0) + (counterpartyPermissionRequests?.length ?? 0)
  return Math.max(0, total - 1)
}

/**
 * "Allow all N from this site": the requests in `queue` that `matches` the one on screen
 * (always including it). The handler grants each of the others exactly as its Allow button
 * would, and calls `markGranted` with their ids; as each then reaches the front of the queue
 * it is passed straight through (`skipping`) instead of being asked again. If a grant fails,
 * `unmark` puts that request back so it is still asked.
 */
export function useAllowAll<R extends { requestID: string; originator?: string }> (
  queue: R[],
  matches: (request: R, active: R) => boolean,
  advance: (requestID?: string) => void
) {
  const granted = useRef(new Set<string>())
  const active = queue[0] as R | undefined
  // Requests already granted (and only waiting to be passed through) are not counted again.
  const targets = allowAllTargets(queue, granted.current, matches)
  const skipping = !!active && granted.current.has(active.requestID)

  // A granted request that left the queue some other way is forgotten (see forgetUnqueued).
  useEffect(() => { forgetUnqueued(granted.current, queue) }, [queue])

  useEffect(() => {
    if (!active || !granted.current.has(active.requestID)) return
    granted.current.delete(active.requestID)
    advance(active.requestID)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.requestID])

  const markGranted = useCallback((ids: string[]) => { ids.forEach(id => granted.current.add(id)) }, [])
  const unmark = useCallback((id: string) => { granted.current.delete(id) }, [])

  return { targets, skipping, markGranted, unmark }
}

const localStore = () => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/**
 * "How long?" on a prompt (promptDuration.ts): the choice for the request on screen, starting on
 * the last choice made for this kind of prompt on this computer ("Always" until one is made).
 * A choice changed and then not used never carries over to the next request.
 *
 * `scope` is ready for PermissionSheet's `scope` prop (null when `enabled` is false).
 * `argsFor(requestID)` gives the grant arguments for a request and, when it is granted, remembers
 * the choice (and an "Until I lock" approval); call it once per request actually granted.
 */
export function usePromptDuration (kind: PromptKind, requestID: string | undefined, enabled = true, withSpending = false, originator?: string) {
  const { t } = useTranslation()
  // "All from this site" (siteTrust.ts): per request, off until ticked. Not for "Once", nor for a
  // site that isn't secure or imitates another one.
  const [trustPick, setTrustPick] = useState<{ requestID?: string; on: boolean }>({ on: false })
  const lookalike = useSiteLookalike(enabled ? originator : undefined)
  const trustable = !!originator && !isInsecureOrigin(originator) && !lookalike
  const [last, setLast] = useState<Duration>(() => readDuration(localStore(), kind))
  const [chosen, setChosen] = useState<{ requestID?: string; scope: Duration }>({ scope: last })
  const offered = durationsFor(kind, withSpending)
  const picked = scopeFor(chosen, requestID, last)
  // A choice the prompt no longer offers (a group's spending limit ticked) falls back to "Always".
  const duration: Duration = offered.includes(picked) ? picked : offered[offered.length - 1]
  const options = offered.map(key => ({ key, label: t(DURATION_LABEL_KEYS[key]), phrase: t(`prompts_duration_phrase_${key}`) }))

  const argsFor = useCallback((id: string) => {
    const args = grantArgs(duration)
    if (duration === 'session') sessionGrants.remember(id)
    // a lasting choice: held until its token is saved, kept on this computer if that fails
    else if (!args.ephemeral) sessionGrants.holdLasting(id, args.expiry ?? 0)
    else sessionGrants.forget(id)
    return args
  }, [duration])

  const trustOffered = trustable && duration !== 'once'
  const trustOn = trustOffered && trustPick.requestID === requestID && trustPick.on

  /** After the answer: remember the choice for the next prompt of this kind (and the site's trust, if ticked). */
  const commit = useCallback(() => {
    writeDuration(localStore(), kind, duration)
    setLast(duration)
    if (trustOn && originator) {
      siteTrust.set(currentBlockScope(), originator, duration)
      try { getWalletService().permissionQueue.grantTrustedWaiting(originator, requestID) } catch (error) { console.warn('[prompts] trusted waiting grants failed:', error) }
    }
  }, [kind, duration, trustOn, originator, requestID])

  return {
    duration,
    argsFor,
    commit,
    scope: enabled
      ? {
          options,
          value: duration,
          onChange: (next: Duration) => setChosen({ requestID, scope: next }),
          variant: 'pills' as const,
          label: t('prompts_duration_label'),
          // A stored approval is a permission token: a small transaction, which may cost a fee.
          hint: isEphemeral(duration) ? undefined : t('perm_fee_note'),
          trust: trustOffered ? { checked: trustOn, onChange: (on: boolean) => setTrustPick({ requestID, on }) } : null,
        }
      : null,
  }
}

/**
 * "Don't allow and block": blocks the app on this profile (blockedApps.ts) and denies every
 * request it has waiting, the one on screen included. A toast offers Undo (the requests stay
 * denied; only the block is lifted).
 */
export function useBlockApp () {
  const { t } = useTranslation()
  const { adminOriginator } = useContext(WalletContext)
  return useCallback(async (originator: string | undefined) => {
    if (!originator) return
    const scope = currentBlockScope()
    const blocked = blockAppNow(originator, adminOriginator ? [adminOriginator] : [])
    try {
      await getWalletService().permissionQueue.denyAllFromOrigin(originator)
    } catch (error) {
      console.error('Error denying a blocked app\'s requests:', error)
    }
    if (blocked) {
      toast.success(t('prompts_blocked_toast', { site: siteLabel(originator) }), {
        action: { label: t('undo'), onClick: () => unblockAppNow(originator, scope) },
      })
    }
  }, [t, adminOriginator])
}
