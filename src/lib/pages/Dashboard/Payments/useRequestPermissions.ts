/**
 * Who may send this wallet payment requests, from the message box (PeerPayClient's
 * payment_requests permissions): allowed, or blocked. Shared by Payments (the "Who can send you
 * requests" sheet, Block on a request) and Contacts (the switch on a person): one load per wallet,
 * every screen hears each change. Changes show at once and go back if the message box refuses.
 * The message box has no "forget": a person is allowed or blocked.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'

export interface RequestPermission { identityKey: string; allowed: boolean }

interface Store {
  rows: RequestPermission[]; loaded: boolean; error: string; loading?: Promise<void>
  /** the box-wide default: anyone may send requests (true), or only people allowed (false) */
  anyone: boolean
}
const BOX = 'payment_requests'
const stores = new WeakMap<object, Store>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

/** `rows` with `key` set to `allowed` (added if new), newest change first. */
export function withPermission(rows: RequestPermission[], key: string, allowed: boolean): RequestPermission[] {
  const id = key.toLowerCase()
  return [{ identityKey: id, allowed }, ...rows.filter(row => row.identityKey.toLowerCase() !== id)]
}

export function permissionFor(rows: RequestPermission[], key: string | undefined | null): RequestPermission | undefined {
  return key ? rows.find(row => row.identityKey.toLowerCase() === key.toLowerCase()) : undefined
}

export function useRequestPermissions() {
  const { peerPayClient, useMessageBox, messageBoxUrl, activeProfile } = useContext(WalletContext)
  const identity = activeProfile?.identityKey
  const available = !!peerPayClient && useMessageBox && !!messageBoxUrl
  const [, setTick] = useState(0)
  useEffect(() => { const listener = () => setTick(n => n + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])

  const store = peerPayClient ? stores.get(peerPayClient) : undefined
  const load = useCallback(async (force = false) => {
    if (!peerPayClient || !available) return
    let current = stores.get(peerPayClient)
    if (!current) { current = { rows: [], loaded: false, error: '', anyone: false }; stores.set(peerPayClient, current) }
    if (current.loading && !force) return current.loading
    const target = current
    // The per-person list, and the box-wide default (no record means only people you allow).
    target.loading = Promise.all([
      peerPayClient.listPaymentRequestPermissions(),
      identity ? peerPayClient.getMessageBoxPermission({ recipient: identity, messageBox: BOX }).catch(() => null) : Promise.resolve(null),
    ])
      .then(([rows, box]) => { target.rows = rows.map(row => ({ identityKey: row.identityKey.toLowerCase(), allowed: row.allowed })); target.anyone = !!box && box.recipientFee === 0; target.error = '' })
      .catch(error => { target.error = (error as Error)?.message || "Couldn't load who can send you requests." })
      .finally(() => { target.loaded = true; target.loading = undefined; notify() })
    return target.loading
  }, [peerPayClient, available, identity])
  useEffect(() => { if (available && peerPayClient && identity && !stores.get(peerPayClient)?.loaded) void load() }, [available, peerPayClient, identity, load])

  /** Allow or block someone; throws (and puts the list back) if the message box refuses. */
  const set = useCallback(async (identityKey: string, allowed: boolean) => {
    if (!peerPayClient || !available) throw new Error('To manage payment requests, set up paying by name in Wallet settings.')
    let current = stores.get(peerPayClient)
    if (!current) { current = { rows: [], loaded: true, error: '', anyone: false }; stores.set(peerPayClient, current) }
    const before = current.rows
    current.rows = withPermission(before, identityKey, allowed)
    notify()
    const release = beginUserWalletOperation()
    try {
      if (allowed) await peerPayClient.allowPaymentRequestsFrom({ identityKey })
      else await peerPayClient.blockPaymentRequestsFrom({ identityKey })
    } catch (error) { current.rows = before; notify(); throw error } finally { release() }
  }, [peerPayClient, available])

  /** Let anyone send requests (people blocked stay blocked), or only people allowed. */
  const setAnyone = useCallback(async (anyone: boolean) => {
    if (!peerPayClient || !available) throw new Error('To manage payment requests, set up paying by name in Wallet settings.')
    const current = stores.get(peerPayClient)
    if (!current) return
    const before = current.anyone
    current.anyone = anyone
    notify()
    const release = beginUserWalletOperation()
    try { await peerPayClient.setMessageBoxPermission({ messageBox: BOX, recipientFee: anyone ? 0 : -1 }) }
    catch (error) { current.anyone = before; notify(); throw error } finally { release() }
  }, [peerPayClient, available])

  return { available, rows: store?.rows ?? [], anyone: !!store?.anyone, loaded: !!store?.loaded, error: store?.error ?? '', set, setAnyone, reload: () => load(true) }
}
