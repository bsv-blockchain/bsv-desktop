/**
 * The open wallet's collectibles for the page, kept between visits (per wallet and network) so
 * going into a collection and back doesn't read every basket again. Refresh (⌘R) and every send
 * or burn read them again.
 *
 * While the page is open it also takes in collectibles other wallets delivered to this one's
 * message box, and retries sends whose delivery didn't go through.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { useWalletRefresh } from '../useWalletRefresh'
import type { Collectible } from './collectiblesModel'
import { loadCollectibles, outboxKey, readOutbox, receiveCollectibles, retryOutbox, writeOutbox, type BasketFinder, type Inbox, type IntakeAttempts, type PendingDelivery } from './collectiblesWallet'
import getBeefForTxid from '../../../utils/getBeefForTxid'

/** Failed intakes per delivery message, kept between visits (receiveCollectibles clears one it keeps refusing). */
function intakeAttempts(key: string): IntakeAttempts {
  const read = (): Record<string, { count: number; first: number }> => {
    try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {} } catch { return {} }
  }
  const write = (rows: Record<string, { count: number; first: number }>) => {
    try { if (Object.keys(rows).length) localStorage.setItem(key, JSON.stringify(rows)); else localStorage.removeItem(key) } catch { /* counted again next time */ }
  }
  return {
    get: id => { const row = read()[id]; return row && Number.isFinite(row.count) && Number.isFinite(row.first) ? row : undefined },
    set: (id, value) => write({ ...read(), [id]: value }),
    delete: id => { const rows = read(); if (id in rows) { delete rows[id]; write(rows) } },
  }
}

interface Snapshot { items: Collectible[]; loaded: boolean; loading: boolean; error: string; failed: string[]; at: number }
const EMPTY: Snapshot = { items: [], loaded: false, loading: false, error: '', failed: [], at: 0 }
/** How long a read stays fresh when coming back to the page. */
const FRESH_MS = 60_000

const cache = new Map<string, Snapshot>()
const listeners = new Set<() => void>()
const inFlight = new Map<string, Promise<void>>()
const publish = (key: string, next: Snapshot) => { cache.set(key, next); for (const listener of listeners) listener() }

/** Reads the wallet's collectibles into the cache under `key`; one read at a time per key. */
function readInto(key: string, wallet: WalletInterface, adminOriginator: string, storage: BasketFinder): Promise<void> {
  const running = inFlight.get(key)
  if (running) return running
  const run = (async () => {
    publish(key, { ...(cache.get(key) ?? EMPTY), loading: true, error: '' })
    try {
      const { items, failed } = await loadCollectibles(wallet, adminOriginator, storage)
      publish(key, { items, failed, loaded: true, loading: false, error: '', at: Date.now() })
    } catch (error) {
      publish(key, { ...(cache.get(key) ?? EMPTY), loading: false, error: (error as Error)?.message || 'error', at: Date.now() })
    }
  })().finally(() => inFlight.delete(key))
  inFlight.set(key, run)
  return run
}

/**
 * Just the items, for search (the command palette): the page's cached list, read the same way when
 * it's missing or stale. Nothing else: no taking in deliveries, no retrying sends.
 */
export function useCollectibleItems(): { items: Collectible[]; loading: boolean; chain: string } {
  const { managers, adminOriginator, chain, activeProfile, switchingNetwork } = useContext(WalletContext)
  const wallet = managers.permissionsManager as unknown as WalletInterface | undefined
  const storage = managers.storageManager as unknown as BasketFinder
  const key = `${activeProfile?.identityKey || ''}:${chain}`
  const [, setTick] = useState(0)
  useEffect(() => { const listener = () => setTick(n => n + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])
  useEffect(() => {
    if (!wallet || switchingNetwork) return
    const current = cache.get(key)
    if (!current?.loaded || Date.now() - current.at > FRESH_MS) void readInto(key, wallet, adminOriginator, storage)
  }, [key, wallet, switchingNetwork]) // eslint-disable-line react-hooks/exhaustive-deps
  const snapshot = cache.get(key) ?? EMPTY
  return { items: snapshot.items, loading: snapshot.loading, chain }
}

export function useCollectibles() {
  const { managers, adminOriginator, chain, activeProfile, peerPayClient, switchingNetwork } = useContext(WalletContext)
  const wallet = managers.permissionsManager as unknown as WalletInterface | undefined
  const storage = managers.storageManager as unknown as BasketFinder
  const identity = activeProfile?.identityKey || ''
  const key = `${identity}:${chain}`
  const [, setTick] = useState(0)
  useEffect(() => { const listener = () => setTick(n => n + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])
  const snapshot = cache.get(key) ?? EMPTY

  const live = useRef({ wallet, storage, adminOriginator, key })
  live.current = { wallet, storage, adminOriginator, key }

  const reload = useCallback(async () => {
    const { wallet, storage, adminOriginator, key } = live.current
    if (!wallet) return
    return readInto(key, wallet, adminOriginator, storage)
  }, [])

  useEffect(() => {
    if (!wallet || switchingNetwork) return
    const current = cache.get(key)
    if (!current?.loaded || Date.now() - current.at > FRESH_MS) void reload()
  }, [key, wallet, switchingNetwork, reload])
  useWalletRefresh(reload)

  // Sends still to be delivered to the recipient's message box.
  const pendingKey = identity ? outboxKey(identity, chain) : ''
  const [pending, setPending] = useState<PendingDelivery[]>(() => pendingKey ? readOutbox(localStorage, pendingKey) : [])
  useEffect(() => { setPending(pendingKey ? readOutbox(localStorage, pendingKey) : []) }, [pendingKey])
  const savePending = useCallback((rows: PendingDelivery[]) => { if (pendingKey) writeOutbox(localStorage, pendingKey, rows); setPending(rows) }, [pendingKey])
  const inbox = peerPayClient as unknown as Inbox | null
  const retryPending = useCallback(async () => {
    if (!inbox || !pendingKey) return false
    // A send whose transaction couldn't be read back gets it from WhatsOnChain once it is there.
    const fetchTransaction = async (txid: string) => (await getBeefForTxid(txid, chain as 'main' | 'test' | 'ttn' | 'tstn')).toBinaryAtomic(txid)
    const left = await retryOutbox(inbox, readOutbox(localStorage, pendingKey), fetchTransaction)
    savePending(left)
    return left.length === 0
  }, [inbox, pendingKey, savePending, chain])

  // Received collectibles: taken in once per visit (and on refresh), quietly; the list reloads if any came.
  const [received, setReceived] = useState(0)
  const receive = useCallback(async () => {
    const { wallet, adminOriginator } = live.current
    if (!wallet || !inbox) return
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      const count = await receiveCollectibles({ wallet, originator: adminOriginator, inbox, attempts: intakeAttempts(`collectibles-intake-v1:${key}`) })
      if (count > 0) { setReceived(count); await reload() }
    } catch { /* tried again next visit */ } finally { release?.() }
  }, [inbox, reload, key])
  useEffect(() => {
    if (!wallet || !inbox || switchingNetwork) return
    void receive()
    if (readOutbox(localStorage, pendingKey).length) void retryPending()
  }, [wallet, inbox, switchingNetwork, receive, retryPending, pendingKey])
  useWalletRefresh(receive)

  return {
    ...snapshot,
    reload,
    wallet,
    originator: adminOriginator,
    chain,
    inbox,
    pending,
    addPending: (row: PendingDelivery) => savePending([...readOutbox(localStorage, pendingKey), row]),
    retryPending,
    received,
    clearReceived: () => setReceived(0),
  }
}
