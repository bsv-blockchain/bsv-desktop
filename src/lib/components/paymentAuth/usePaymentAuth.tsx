/**
 * Touch ID for payments (services/paymentAuth/paymentAuth.ts has the rules): before a payment at
 * or over the chosen amount goes out, ask for Touch ID / Windows Hello when it's on for this
 * computer, else this computer's password (ReauthSheet). Asked every time: a payment never rides
 * on an earlier confirmation.
 *
 *   const payAuth = usePaymentAuth()
 *   if (!(await payAuth.confirm({ satoshis, originator }))) return   // cancelled: nothing is paid
 *   …
 *   {payAuth.sheet}
 *
 * `verify` asks regardless of the amount (turning the setting on asks once, as mobile does).
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { moveApprovalsToApp } from '../permissions/approvalSurface'
import ReauthSheet from '../ReauthSheet'
import { studioHost, nativeTransferHost } from '../../../../integrations/color-ttn/bridge'
import { useAmountFormat } from '../permissions/hooks'
import { siteLabel } from '../permissions/site'
import { paymentAuthPlan, readPaymentAuth, requiresPaymentAuth } from '../../services/paymentAuth/paymentAuth'

type Ask = { title: string; description?: string; biometrics: boolean }

const localStore = () => {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function usePaymentAuth() {
  const { t } = useTranslation()
  const { activeProfile } = useContext(WalletContext)
  const { onFocusRequested } = useContext(UserContext)
  const amounts = useAmountFormat()
  const [ask, setAsk] = useState<Ask | null>(null)
  const pending = useRef<((ok: boolean) => void) | null>(null)

  const finish = useCallback((ok: boolean) => {
    const resolve = pending.current
    pending.current = null
    setAsk(null)
    resolve?.(ok)
  }, [])
  // Leaving the screen mid-check is a cancel: nothing is paid.
  useEffect(() => () => { pending.current?.(false); pending.current = null }, [])

  /** Asks now, whatever the amount. True once it checked out; false when cancelled. */
  const verify = useCallback(async ({ title, description }: { title: string; description?: string }): Promise<boolean> => {
    // One check at a time: a second click (or ⌘↵) while it is open does nothing.
    if (pending.current) return false
    const api = typeof window === 'undefined' ? undefined : (window as any).electronAPI?.vault as Window['electronAPI']['vault'] | undefined
    // Outside the desktop app there is nothing to check with (the setting can't be turned on there).
    if (!api) return true
    let plan = paymentAuthPlan(null, false)
    try { plan = paymentAuthPlan(await api.status()) } catch { /* unreadable: ask for the password */ }
    if (!plan.ask) return true
    // The check needs the keyboard (and Touch ID's own sheet): a prompt in the popup by the tray
    // icon moves into the app's window, which comes forward (approvalSurface.ts).
    try { await moveApprovalsToApp(onFocusRequested) } catch { /* the check still opens */ }
    return new Promise<boolean>(resolve => {
      pending.current = resolve
      setAsk({ title, description, biometrics: plan.biometrics })
    })
  }, [onFocusRequested])

  /** Asks when Touch ID for payments covers `satoshis`; true right away otherwise. */
  const confirm = useCallback(async ({ satoshis, originator, ttnTransfer }: { satoshis: number; originator?: string; ttnTransfer?: boolean }): Promise<boolean> => {
    const settings = readPaymentAuth(localStore(), activeProfile?.identityKey)
    if (!requiresPaymentAuth({ ...settings, satoshis })) return true
    if (studioHost && originator === nativeTransferHost && ttnTransfer) {
      const units = satoshis === 1 ? 'TTN sat' : 'TTN sats'
      return verify({ title: 'Allow ' + satoshis.toLocaleString() + ' ' + units + ' for this test transfer?' })
    }
    const amount = amounts.text(satoshis)
    return verify({
      title: originator ? t('payauth_prompt_site', { amount, site: siteLabel(originator) }) : t('payauth_prompt', { amount }),
    })
  }, [activeProfile?.identityKey, amounts, t, verify])

  // The title stays while the sheet slides away.
  const last = useRef<Ask | null>(null)
  if (ask) last.current = ask
  const shown = ask ?? last.current

  const sheet = <ReauthSheet
    open={ask !== null}
    onClose={() => finish(false)}
    onConfirmed={() => finish(true)}
    title={shown?.title ?? ''}
    description={shown?.description}
    biometrics={!!shown?.biometrics}
  />

  return { confirm, verify, busy: ask !== null, sheet }
}
