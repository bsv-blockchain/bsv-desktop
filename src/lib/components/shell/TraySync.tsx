/**
 * Keeps the tray menu (electron/tray.ts) in step with the open wallet: its balance as the app shows
 * it (and the counterpart), its name and network, payment requests and app approvals waiting, and
 * the people to pay in one click. Mounted inside the dashboard, so it only runs while the wallet is
 * unlocked; going away (lock, profile switch) tells the tray the wallet is locked. It also follows
 * the tray's "go to" requests (Pay, Get paid, Settings…).
 */
import { useContext, useEffect, useRef, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../WalletContext'
import { ExchangeRateContext } from '../AmountDisplay/ExchangeRateContextProvider'
import { formatSatoshis, formatSatoshisAsFiat, satoshisOptions } from '../AmountDisplay/amountFormatHelpers'
import { loadAccountBalance } from '../../utils/loadAccountBalance'
import { usePaymentRequestCount } from './usePaymentsWaiting'
import { useHideBalance } from '../../pages/Dashboard/home/BalanceCard'
import { useQuickPeople } from '../../pages/Dashboard/home/useQuickPeople'
import type { TrayWalletState } from '../../../global'

const FIAT = ['USD', 'EUR', 'GBP']

export default function TraySync() {
  const tray = typeof window === 'undefined' ? undefined : window.electronAPI?.tray
  const { t } = useTranslation()
  const history = useHistory()
  const wallet = useContext(WalletContext)
  const { managers, adminOriginator, chain, activeProfile, settings } = wallet
  const rates = useContext<any>(ExchangeRateContext)
  const [hidden] = useHideBalance()
  const requests = usePaymentRequestCount()
  const people = useQuickPeople()
  const [balance, setBalance] = useState<number | null>(null)

  // The balance: read now, and again whenever a payment moves it.
  useEffect(() => {
    const source = managers.permissionsManager
    if (!tray || !source) return
    let alive = true
    let timer: number | undefined
    const read = () => { void loadAccountBalance(source, adminOriginator).then(amount => { if (alive) setBalance(amount) }).catch(() => { /* keep the last one */ }) }
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 400) }
    read()
    window.addEventListener('balance-changed', soon)
    window.addEventListener('tx-status-changed', soon)
    return () => { alive = false; window.clearTimeout(timer); window.removeEventListener('balance-changed', soon); window.removeEventListener('tx-status-changed', soon) }
  }, [tray, managers.permissionsManager, adminOriginator, chain, activeProfile?.identityKey])

  // Formatted as AmountDisplay does: the chosen unit first, then its counterpart (money on mainnet only).
  const currency = (settings?.currency || '').toString().toUpperCase()
  const fiatFirst = currency ? FIAT.includes(currency) : !!rates.isFiatPreferred
  const satsFormat = satoshisOptions.satsFormats[(rates.satsFormatIndex || 0) % satoshisOptions.satsFormats.length]
  const fiatFormat = satoshisOptions.fiatFormats[(rates.fiatFormatIndex || 0) % satoshisOptions.fiatFormats.length]
  const sats = balance === null ? '' : formatSatoshis(balance, false, false, satsFormat, currency)
  const fiat = balance === null || chain !== 'main' || !rates.satoshisPerUSD ? '' : formatSatoshisAsFiat(balance, rates.satoshisPerUSD, fiatFormat, currency, rates.eurPerUSD, rates.gbpPerUSD) || ''
  const usableFiat = fiat && fiat !== '...' ? fiat : ''
  const primary = fiatFirst && usableFiat ? usableFiat : sats
  const other = fiatFirst && usableFiat ? sats : usableFiat ? `≈ ${usableFiat}` : ''

  const approvals = wallet.basketRequests.length + wallet.certificateRequests.length + wallet.protocolRequests.length
    + wallet.spendingRequests.length + wallet.groupPermissionRequests.length + (wallet.counterpartyPermissionRequests?.length || 0)

  const state: TrayWalletState = {
    unlocked: true,
    walletName: activeProfile?.name || t('home_my_wallet'),
    network: chain,
    balance: primary || undefined,
    balanceOther: other || undefined,
    hidden,
    requests,
    approvals,
    people: people.map(person => ({ name: person.name, recipient: person.recipient })),
    identityKey: activeProfile?.identityKey,
  }
  const key = JSON.stringify(state)
  const sent = useRef('')
  useEffect(() => {
    if (!tray || key === sent.current) return
    sent.current = key
    tray.update(JSON.parse(key))
  }, [tray, key])
  // Leaving the dashboard (locking, switching profile): the menu goes back to "locked".
  useEffect(() => () => { sent.current = ''; tray?.update({ unlocked: false }) }, [tray])

  // The tray's "go to": only places inside the wallet.
  useEffect(() => tray?.onNavigate(route => {
    if (typeof route === 'string' && /^\/dashboard(\/|\?|$)/.test(route)) history.push(route)
  }), [tray, history])

  return null
}
