/**
 * Keeps the tray menu (electron/tray.ts) in step with the open wallet: its balance as the app shows
 * it (and the counterpart), its name and network and whether that network answers, what's waiting
 * (approvals and payment requests, by name), the latest actions, the people to pay in one click,
 * the payment link, profiles, recent apps, the auto-lock timer and the notification mute. Mounted
 * inside the dashboard, so it only runs while the wallet is unlocked; going away (lock, profile
 * switch) tells the tray the wallet is locked. It also follows the tray's "go to" requests (Pay,
 * Get paid, Settings…) and applies its actions (Hide balance, Switch profile, Mute), checked first.
 */
import { useContext, useEffect, useRef, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { WalletAction } from '@bsv/sdk'

import { WalletContext } from '../../WalletContext'
import { ExchangeRateContext } from '../AmountDisplay/ExchangeRateContextProvider'
import { formatSatoshis, formatSatoshisAsFiat, satoshisOptions } from '../AmountDisplay/amountFormatHelpers'
import { loadAccountBalance } from '../../utils/loadAccountBalance'
import { readRecentActions } from '../../utils/walletOverview'
import { WALLET_OVERVIEW_READ_EVENT, type WalletOverviewReadDetail } from '../../hooks/useWalletOverview'
import { usePaymentRequests } from './usePaymentsWaiting'
import { useHideBalance } from '../../pages/Dashboard/home/BalanceCard'
import { useQuickPeople } from '../../pages/Dashboard/home/useQuickPeople'
import { useContacts } from '../../pages/Dashboard/Contacts/useContacts'
import { findContact } from '../../pages/Dashboard/Contacts/contactsModel'
import { useActionWho, whoName } from '../../pages/Dashboard/activity/ActivityParts'
import { actionTimeOf } from '../../pages/Dashboard/activity/activityModel'
import { useActionTimes } from '../../pages/Dashboard/activity/useActionTimes'
import { peerPayLink } from '../../pages/Dashboard/Payments/paymentProtocol'
import { WALLET_PROFILES_CHANGED_EVENT } from '../../navigation/useProfileCount'
import { muteDeadline, readMutedUntil, writeMutedUntil, NOTIFICATIONS_MUTED_EVENT, NOTIFICATIONS_MUTED_KEY } from '../../utils/notificationSettings'
import { getCommands } from './commands'
import { profileCommandId } from './profileCommands'
import { readProfileLayout, visibleProfiles } from '../../services/profileOrder'
import { autoLockAt } from './useAutoLock'
import { appUrl, errorKindOf, parseTrayAction, recentItems, requesterName, trayProfileId, waitingItems } from './trayModel'
import type { TrayWalletState } from '../../../global'

const FIAT = ['USD', 'EUR', 'GBP']
/** How often the auto-lock deadline is looked at (it moves with every key press). */
const LOCK_TIMER_MS = 30_000

export default function TraySync() {
  const tray = typeof window === 'undefined' ? undefined : window.electronAPI?.tray
  const { t } = useTranslation()
  const history = useHistory()
  const wallet = useContext(WalletContext)
  const { managers, adminOriginator, chain, activeProfile, settings, useMessageBox, messageBoxUrl, recentApps } = wallet
  const rates = useContext<any>(ExchangeRateContext)
  const [hidden, setHidden] = useHideBalance()
  const paymentRequests = usePaymentRequests()
  const people = useQuickPeople()
  const { contacts } = useContacts()
  const whoOf = useActionWho()
  const [balance, setBalance] = useState<number | null>(null)
  const [actions, setActions] = useState<WalletAction[]>([])
  const times = useActionTimes(actions)
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const [readError, setReadError] = useState('')
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  const [lockAt, setLockAt] = useState<number | null>(null)
  const [mutedUntil, setMutedUntil] = useState(() => readMutedUntil())
  const [profiles, setProfiles] = useState<{ id: string; name: string; active: boolean }[]>([])

  // The balance and the latest actions: read now, and again whenever a payment moves them. This
  // read (and any page's, through WALLET_OVERVIEW_READ_EVENT) is what "checked 2 min ago" means.
  useEffect(() => {
    const source = managers.permissionsManager
    if (!tray || !source) return
    let alive = true
    let timer: number | undefined
    setCheckedAt(null); setReadError('')
    const read = () => {
      void Promise.all([loadAccountBalance(source, adminOriginator), readRecentActions(source, adminOriginator, 5)])
        .then(([amount, recent]) => { if (!alive) return; setBalance(amount); setActions(recent.actions); setCheckedAt(Date.now()); setReadError('') })
        .catch(error => { if (alive) setReadError(String(error?.message || 'failed')) }) // keep the last figures
    }
    const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 400) }
    const onOverview = (event: Event) => {
      const detail = (event as CustomEvent<WalletOverviewReadDetail>).detail
      if (detail?.at) { setCheckedAt(detail.at); setReadError('') } else if (detail?.error) setReadError(detail.error)
    }
    read()
    window.addEventListener('balance-changed', soon)
    window.addEventListener('tx-status-changed', soon)
    window.addEventListener(WALLET_OVERVIEW_READ_EVENT, onOverview)
    return () => {
      alive = false; window.clearTimeout(timer)
      window.removeEventListener('balance-changed', soon)
      window.removeEventListener('tx-status-changed', soon)
      window.removeEventListener(WALLET_OVERVIEW_READ_EVENT, onOverview)
    }
  }, [tray, managers.permissionsManager, adminOriginator, chain, activeProfile?.identityKey])

  // Online or not; coming back reads again.
  useEffect(() => {
    const up = () => { setOnline(true); window.dispatchEvent(new Event('balance-changed')) }
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])

  // The auto-lock deadline, to the minute (so key presses don't resend the state).
  useEffect(() => {
    const look = () => { const at = autoLockAt(); setLockAt(at ? Math.ceil(at / 60_000) * 60_000 : null) }
    look()
    const timer = window.setInterval(look, LOCK_TIMER_MS)
    window.addEventListener('auto-lock-changed', look)
    return () => { window.clearInterval(timer); window.removeEventListener('auto-lock-changed', look) }
  }, [])

  // The notification mute (set here from the tray, or anywhere else).
  useEffect(() => {
    const reread = () => setMutedUntil(readMutedUntil())
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === NOTIFICATIONS_MUTED_KEY) reread() }
    window.addEventListener(NOTIFICATIONS_MUTED_EVENT, reread)
    window.addEventListener('storage', onStorage)
    // An ended mute drops off the menu within a minute.
    const timer = window.setInterval(reread, 60_000)
    return () => { window.removeEventListener(NOTIFICATIONS_MUTED_EVENT, reread); window.removeEventListener('storage', onStorage); window.clearInterval(timer) }
  }, [])

  // Profiles (recovery-phrase and WAB wallets that have them), read again when they change: in
  // their display order, hidden ones left out (services/profileOrder.ts).
  const [profilesVersion, setProfilesVersion] = useState(0)
  useEffect(() => {
    const reread = () => setProfilesVersion(version => version + 1)
    window.addEventListener(WALLET_PROFILES_CHANGED_EVENT, reread)
    return () => window.removeEventListener(WALLET_PROFILES_CHANGED_EVENT, reread)
  }, [])
  useEffect(() => {
    const manager: any = managers.walletManager
    if (typeof manager?.listProfiles !== 'function') { setProfiles([]); return }
    let alive = true
    Promise.resolve(manager.listProfiles()).then((list: any[]) => {
      if (!alive) return
      const all = (list || []).filter(profile => Array.isArray(profile?.id))
      const rows = visibleProfiles(all, readProfileLayout(manager, all), activeProfile?.identityKey).map(profile => ({
        id: trayProfileId(profile.id),
        name: String(profile.name || t('home_my_wallet')),
        active: !!profile.active || (!!activeProfile?.identityKey && profile.identityKey === activeProfile.identityKey),
      }))
      setProfiles(rows.length > 1 ? rows : [])
    }).catch(() => { if (alive) setProfiles([]) })
    return () => { alive = false }
  }, [managers.walletManager, activeProfile?.identityKey, profilesVersion, t])

  // Formatted as AmountDisplay does: the chosen unit first, then its counterpart (money on mainnet only).
  const currency = (settings?.currency || '').toString().toUpperCase()
  const fiatFirst = currency ? FIAT.includes(currency) : !!rates.isFiatPreferred
  const satsFormat = satoshisOptions.satsFormats[(rates.satsFormatIndex || 0) % satoshisOptions.satsFormats.length]
  const fiatFormat = satoshisOptions.fiatFormats[(rates.fiatFormatIndex || 0) % satoshisOptions.fiatFormats.length]
  const formatSats = (amount: number) => formatSatoshis(amount, false, false, satsFormat, currency)
  const sats = balance === null ? '' : formatSats(balance)
  const fiat = balance === null || chain !== 'main' || !rates.satoshisPerUSD ? '' : formatSatoshisAsFiat(balance, rates.satoshisPerUSD, fiatFormat, currency, rates.eurPerUSD, rates.gbpPerUSD) || ''
  const usableFiat = fiat && fiat !== '...' ? fiat : ''
  const primary = fiatFirst && usableFiat ? usableFiat : sats
  const other = fiatFirst && usableFiat ? sats : usableFiat ? `≈ ${usableFiat}` : ''

  const queues = {
    basket: wallet.basketRequests, certificate: wallet.certificateRequests, protocol: wallet.protocolRequests,
    spending: wallet.spendingRequests, group: wallet.groupPermissionRequests, counterparty: wallet.counterpartyPermissionRequests,
  }
  const approvals = Object.values(queues).reduce((sum, queue) => sum + (queue?.length || 0), 0)
  const requests = paymentRequests.count
  const waiting = waitingItems({
    queues, requests: paymentRequests.items, hidden, format: formatSats,
    nameOf: key => requesterName(key, findContact(contacts, key)?.name),
  })
  const recent = recentItems(actions, {
    hidden, format: formatSats,
    who: action => whoName(whoOf(action)) || String(action.description || '').slice(0, 60),
    timeOf: action => (action.txid ? times.get(action.txid) : undefined) ?? actionTimeOf(action),
  })
  let paymentLink = ''
  try { paymentLink = activeProfile?.identityKey ? peerPayLink(activeProfile.identityKey, useMessageBox && messageBoxUrl ? messageBoxUrl : undefined, undefined, undefined, chain) : '' } catch { paymentLink = '' }
  const apps = [...(recentApps || [])].sort((a: any, b: any) => (b?.timestamp || 0) - (a?.timestamp || 0)).flatMap((app: any) => {
    const url = appUrl(app?.domain)
    return url ? [{ name: String(app.name || app.domain).slice(0, 60), url }] : []
  }).slice(0, 5)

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
    online,
    checkedAt: checkedAt || undefined,
    errorKind: errorKindOf(readError, online),
    autoLockAt: lockAt || undefined,
    waiting,
    recent,
    paymentLink: paymentLink || undefined,
    profiles,
    apps,
    mutedUntil: mutedUntil || undefined,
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

  // The tray's actions, checked again here: Hide balance, Switch profile (the palette's own
  // command, so the same checks run), Mute notifications.
  const hide = useRef(setHidden)
  hide.current = setHidden
  useEffect(() => tray?.onAction?.(request => {
    const parsed = parseTrayAction(request)
    if (!parsed) return
    if (parsed.action === 'hide-balance') hide.current(parsed.value)
    else if (parsed.action === 'mute') writeMutedUntil(muteDeadline(parsed.value))
    else {
      const command = getCommands().find(entry => entry.id === profileCommandId({ id: parsed.value.split(',').map(Number) }))
      command?.perform()
    }
  }), [tray])

  return null
}
