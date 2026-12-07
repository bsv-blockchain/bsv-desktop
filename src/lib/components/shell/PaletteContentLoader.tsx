/**
 * Reads what the palette searches besides commands (paletteContent.ts): contacts, connected apps
 * and the app directory, recent activity. Mounted only while the palette is open, so a closed
 * palette costs nothing. The directory and activity are kept for a short while between opens
 * (activity until the wallet says something changed), so reopening is instant.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WalletAction, WalletInterface } from '@bsv/sdk'
import { AppCatalog as AppCatalogAPI } from 'metanet-apps'
import type { PublishedApp } from 'metanet-apps/src/types'
import { WalletContext } from '../../WalletContext'
import { readRecentActions } from '../../utils/walletOverview'
import { formatSatoshis } from '../AmountDisplay/amountFormatHelpers'
import { useContacts } from '../../pages/Dashboard/Contacts/useContacts'
import { catalogCards, type AppCard } from '../../pages/Dashboard/Apps/appsModel'
import { useActionWho, whoName } from '../../pages/Dashboard/activity/ActivityParts'
import { fallbackTitleKey, knownDescriptionKey } from '../../pages/Dashboard/activity/activityModel'
import { useHideBalance } from '../../pages/Dashboard/activity/useHideBalance'
import { activityItems, appItems, contactItems, type ContentItem } from './paletteContent'

/** How many recent actions are searched. */
const ACTIVITY_LIMIT = 100
const DIRECTORY_TTL = 10 * 60_000
const ACTIVITY_TTL = 60_000

interface Cached<T> { key: string; at: number; value?: T; pending?: Promise<T> }

/** One read at a time per key, kept for `ttl`; a failure is not kept. */
function cachedRead<T>(slot: { current: Cached<T> | null }, key: string, ttl: number, read: () => Promise<T>): Promise<T> {
  const entry = slot.current
  if (entry && entry.key === key) {
    if (entry.pending) return entry.pending
    if (entry.value !== undefined && Date.now() - entry.at < ttl) return Promise.resolve(entry.value)
  }
  const next: Cached<T> = { key, at: 0 }
  next.pending = read().then(value => { next.value = value; next.at = Date.now(); next.pending = undefined; return value },
    error => { if (slot.current === next) slot.current = null; throw error })
  slot.current = next
  return next.pending
}

const directoryCache: { current: Cached<AppCard[]> | null } = { current: null }
const activityCache: { current: Cached<WalletAction[]> | null } = { current: null }

// What the wallet reports as changed makes the next open read activity again.
if (typeof window !== 'undefined') {
  const forget = () => { activityCache.current = null }
  window.addEventListener('balance-changed', forget)
  window.addEventListener('tx-status-changed', forget)
}

export default function PaletteContentLoader({ onChange }: { onChange: (items: ContentItem[], loading: boolean) => void }) {
  const { t } = useTranslation()
  const { managers, adminOriginator, chain, activeProfile, recentApps } = useContext(WalletContext)
  const wallet = managers?.permissionsManager as WalletInterface | undefined
  const { contacts, loaded: contactsLoaded } = useContacts()
  const whoOf = useActionWho()
  const [masked] = useHideBalance()

  const [directory, setDirectory] = useState<AppCard[]>(() => directoryCache.current?.key === chain ? directoryCache.current.value ?? [] : [])
  const [directoryLoading, setDirectoryLoading] = useState(true)
  useEffect(() => {
    let alive = true
    cachedRead(directoryCache, chain, DIRECTORY_TTL, async () => catalogCards(await new AppCatalogAPI({ networkPreset: chain === 'main' ? 'mainnet' : 'testnet' }).findApps() as PublishedApp[]))
      .then(cards => { if (alive) setDirectory(cards) })
      .catch(() => { /* the directory is a nicety here; Apps says when it can't load */ })
      .finally(() => { if (alive) setDirectoryLoading(false) })
    return () => { alive = false }
  }, [chain])

  const activityKey = `${chain}:${activeProfile?.identityKey ?? ''}`
  const [actions, setActions] = useState<WalletAction[]>(() => activityCache.current?.key === activityKey ? activityCache.current.value ?? [] : [])
  const [actionsLoading, setActionsLoading] = useState(true)
  useEffect(() => {
    let alive = true
    if (!wallet) { setActionsLoading(false); return }
    cachedRead(activityCache, activityKey, ACTIVITY_TTL, async () => (await readRecentActions(wallet, adminOriginator, ACTIVITY_LIMIT)).actions)
      .then(list => { if (alive) setActions(list) })
      .catch(() => { /* Activity shows its own error */ })
      .finally(() => { if (alive) setActionsLoading(false) })
    return () => { alive = false }
  }, [wallet, adminOriginator, activityKey])

  const items = useMemo(() => {
    const people = contactItems(contacts, { pay: t('contacts_pay'), address: t('contacts_kind_address') })
    const connected = (recentApps ?? []).filter(app => typeof app?.domain === 'string' && app.domain)
      .map(app => ({ name: app.name, domain: app.domain, icon: app.iconImageUrl }))
    const apps = appItems(connected, directory, { manage: t('apps_menu_manage'), details: t('palx_app_details'), connected: t('palx_app_connected') })
    const recent = activityItems(actions.map(action => {
      const who = whoOf(action)
      const name = whoName(who)
      const known = knownDescriptionKey(action.description)
      const description = known ? t(known) : action.description || t(fallbackTitleKey(action))
      const title = who.contact ? name : description
      return {
        txid: action.txid,
        satoshis: action.satoshis,
        title,
        who: name || undefined,
        description,
        amount: masked ? '' : formatSatoshis(action.satoshis, true, true),
      }
    }))
    return [...people, ...apps, ...recent]
  }, [contacts, recentApps, directory, actions, whoOf, masked, t])

  const loading = (!contactsLoaded && !!wallet) || directoryLoading || actionsLoading
  useEffect(() => { onChange(items, loading) }, [items, loading, onChange])
  return null
}
