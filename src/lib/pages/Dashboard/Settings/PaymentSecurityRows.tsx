/**
 * Two payment settings for the open wallet, in Settings › Security (rows for SettingsSection):
 *
 *   Pay apps automatically   auto-pay's most per payment (services/autoPay): Always ask, or up to
 *                            100 / 1,000 / 10,000 / 100,000 sats (the default). Apps can have
 *                            their own choice on their Manage access page.
 *   Touch ID for payments    ask before money goes out (services/paymentAuth), and from how much.
 *                            "Windows Hello for payments" on Windows; elsewhere "Confirm payments
 *                            with your password". Turning it on, off, or asking less often each
 *                            ask once first, as mobile does.
 *
 * Both are kept per profile. The check wins over auto-pay: with "Every payment", nothing is
 * auto-paid, and the auto-pay row says so.
 */
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { MenuItem, Select, Switch } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'
import { biometricPlatform } from '../../../utils/lockScreen'
import { usePaymentAuth } from '../../../components/paymentAuth/usePaymentAuth'
import { useSatsLabel } from '../../../components/autoPay/useSatsLabel'
import { AUTO_PAY_THRESHOLDS, AUTO_PAY_CHANGED_EVENT } from '../../../services/autoPay/autoPaySettings'
import { readThresholdNow, storage as autoPayStorage, writeThresholdNow } from '../../../services/autoPay/autoPayStore'
import {
  PAYMENT_AUTH_CHANGED_EVENT, PAYMENT_AUTH_THRESHOLDS, isPaymentAuthThreshold, readPaymentAuth, writePaymentAuth,
  type PaymentAuthSettings,
} from '../../../services/paymentAuth/paymentAuth'
import type { RowSpec } from './settingsRows'

/** The setting's name: after the platform's biometrics, or the password where there are none. */
export function usePaymentAuthTitle (): string {
  const { t } = useTranslation()
  const platform = biometricPlatform()
  return platform === 'other' ? t('payauth_title_password') : t('payauth_title_bio', { name: t(`sec_item_bio_${platform}`) })
}

export function usePaymentSecurityRows ({ controlWidth, biometricsOn }: { controlWidth: number; biometricsOn: boolean }): { rows: RowSpec[]; sheet: ReactNode } {
  const { t } = useTranslation()
  const { activeProfile } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey
  const sats = useSatsLabel()
  const authTitle = usePaymentAuthTitle()
  const platform = biometricPlatform()
  const bioName = t(`sec_item_bio_${platform}`)
  const payAuth = usePaymentAuth()

  const [threshold, setThreshold] = useState(() => readThresholdNow(identityKey))
  const [auth, setAuth] = useState<PaymentAuthSettings>(() => readPaymentAuth(autoPayStorage(), identityKey))
  useEffect(() => {
    const read = () => { setThreshold(readThresholdNow(identityKey)); setAuth(readPaymentAuth(autoPayStorage(), identityKey)) }
    read()
    window.addEventListener(AUTO_PAY_CHANGED_EVENT, read)
    window.addEventListener(PAYMENT_AUTH_CHANGED_EVENT, read)
    return () => { window.removeEventListener(AUTO_PAY_CHANGED_EVENT, read); window.removeEventListener(PAYMENT_AUTH_CHANGED_EVENT, read) }
  }, [identityKey])

  // There must be something to check with: this computer's password (the vault).
  const [hasVault, setHasVault] = useState(false)
  useEffect(() => {
    let alive = true
    const api = (window as any).electronAPI?.vault as Window['electronAPI']['vault'] | undefined
    void api?.status().then(status => { if (alive) setHasVault(!!status?.hasVault) }).catch(() => { /* not in the desktop app */ })
    return () => { alive = false }
  }, [])

  const saveAuth = (next: Partial<PaymentAuthSettings>) => {
    setAuth(writePaymentAuth(autoPayStorage(), identityKey, next))
    try { window.dispatchEvent(new CustomEvent(PAYMENT_AUTH_CHANGED_EVENT)) } catch { /* no window */ }
  }
  const [changing, setChanging] = useState(false)
  const changeAuth = async (next: Partial<PaymentAuthSettings>, title: string, done?: string) => {
    if (changing || !identityKey) return
    setChanging(true)
    try {
      if (!(await payAuth.verify({ title }))) return
      saveAuth(next)
      if (done) toast.success(done)
    } finally { setChanging(false) }
  }
  const toggleAuth = (on: boolean) => void changeAuth({ enabled: on },
    t(on ? 'payauth_enable_prompt' : 'payauth_disable_prompt', { name: authTitle }),
    t(on ? 'payauth_on_toast' : 'payauth_off_toast'))
  const chooseAuthThreshold = (value: number) => {
    if (!isPaymentAuthThreshold(value) || value === auth.thresholdSats) return
    // Asking for more payments needs no check; asking for fewer does.
    const lessOften = auth.thresholdSats === 0 || (value !== 0 && value > auth.thresholdSats)
    if (lessOften) void changeAuth({ thresholdSats: value }, t('payauth_change_prompt'))
    else saveAuth({ thresholdSats: value })
  }
  const chooseThreshold = (value: number) => { writeThresholdNow(identityKey, value); setThreshold(value) }

  if (!identityKey) return { rows: [], sheet: null }

  const everyPayment = auth.enabled && auth.thresholdSats === 0
  const autoPayHint = everyPayment
    ? t('autopay_setting_off_payauth', { name: authTitle })
    : auth.enabled && threshold >= auth.thresholdSats && threshold > 0
      ? `${t('autopay_setting_hint')} ${t('autopay_setting_hint_payauth', { amount: sats(auth.thresholdSats) })}`
      : t('autopay_setting_hint')

  const rows: RowSpec[] = [
    { kind: 'control', id: 'auto-pay', title: t('autopay_setting_title'), description: autoPayHint,
      text: ['auto pay automatic automatically payments small micropayments approve threshold limit apps sites spending security'], render: ({ titleId, hintId }) =>
        <Select size="small" labelId={titleId} value={AUTO_PAY_THRESHOLDS.includes(threshold) ? threshold : ''} onChange={event => chooseThreshold(Number(event.target.value))} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: controlWidth }}>
          {AUTO_PAY_THRESHOLDS.map(value => <MenuItem key={value} value={value}>{value === 0 ? t('autopay_always_ask') : t('autopay_up_to', { amount: sats(value) })}</MenuItem>)}
        </Select> },
  ]
  if (hasVault) {
    rows.push({ kind: 'control', id: 'payment-auth', title: authTitle,
      description: platform !== 'other' && !biometricsOn ? t('payauth_setting_hint_password', { name: bioName }) : t('payauth_setting_hint'),
      text: ['touch id windows hello fingerprint face biometrics password confirm payments pay send security'], render: ({ titleId, hintId }) =>
        <Switch checked={auth.enabled} disabled={changing} onChange={event => toggleAuth(event.target.checked)} inputProps={{ 'aria-labelledby': titleId, 'aria-describedby': hintId }} /> })
    if (auth.enabled) {
      rows.push({ kind: 'control', id: 'payment-auth-amount', title: t('payauth_when_title'), description: t('payauth_when_hint'),
        text: ['touch id windows hello payments amount threshold every payment security'], render: ({ titleId, hintId }) =>
          <Select size="small" labelId={titleId} value={auth.thresholdSats} disabled={changing} onChange={event => chooseAuthThreshold(Number(event.target.value))} SelectDisplayProps={{ 'aria-describedby': hintId } as any} sx={{ width: controlWidth }}>
            {PAYMENT_AUTH_THRESHOLDS.map(value => <MenuItem key={value} value={value}>{value === 0 ? t('payauth_every') : t('payauth_from', { amount: sats(value) })}</MenuItem>)}
          </Select> })
    }
  }
  return { rows, sheet: payAuth.sheet }
}
