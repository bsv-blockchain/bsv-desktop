import { useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../WalletContext'
import { outboxStorageKey, readOutbox, subscribeOutbox } from '../../pages/Dashboard/Payments/outbox'
import { listKeptDirectPayments, subscribeKeptDirectPayments } from '../../pages/Dashboard/Payments/directPayments'
import { countWaiting, requestsFor, subscribePaymentRequests, type PaymentRequestsDetail } from './paymentsWaiting'

/** How many payments wait for the open wallet (see paymentsWaiting.ts). Event-driven only. */
export function usePaymentsWaiting(): number {
  const { managers, chain, adminOriginator, messageBoxReceived } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const [identity, setIdentity] = useState('')
  const [stored, setStored] = useState({ outbox: 0, kept: 0 })
  const [lastRequests, setLastRequests] = useState<PaymentRequestsDetail | null>(null)

  // The same identity the Payments page keys its saved payments by.
  useEffect(() => {
    let alive = true
    setIdentity('')
    if (wallet) wallet.getPublicKey({ identityKey: true }, adminOriginator).then(result => { if (alive) setIdentity(result.publicKey) }).catch(() => {})
    return () => { alive = false }
  }, [wallet, chain, adminOriginator])

  useEffect(() => {
    setStored({ outbox: 0, kept: 0 })
    if (!identity) return
    const key = outboxStorageKey(identity, chain)
    const read = () => setStored({
      outbox: countWaiting({ outbox: readOutbox(key) }),
      kept: countWaiting({ kept: listKeptDirectPayments(identity, chain).payments }),
    })
    read()
    const stopOutbox = subscribeOutbox(changed => { if (changed === key) read() })
    const stopKept = subscribeKeptDirectPayments(read)
    return () => { stopOutbox(); stopKept() }
  }, [identity, chain])

  // The last count stays until the wallet or network changes.
  useEffect(() => {
    setLastRequests(null)
    return subscribePaymentRequests(setLastRequests)
  }, [wallet, chain])

  return requestsFor(lastRequests, identity, chain) + stored.outbox + stored.kept + countWaiting({ received: messageBoxReceived })
}

/** Payment requests waiting for this wallet, as the Payments page last counted them (0 until it has). */
export function usePaymentRequestCount(): number {
  return usePaymentRequests().count
}

/** The same, with the first few requests (who asks, how much) when the Payments page listed them. */
export function usePaymentRequests(): { count: number; items: { sender: string; amount: number }[] } {
  const { managers, chain, adminOriginator } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const [identity, setIdentity] = useState('')
  const [lastRequests, setLastRequests] = useState<PaymentRequestsDetail | null>(null)
  useEffect(() => {
    let alive = true
    setIdentity('')
    if (wallet) wallet.getPublicKey({ identityKey: true }, adminOriginator).then(result => { if (alive) setIdentity(result.publicKey) }).catch(() => {})
    return () => { alive = false }
  }, [wallet, chain, adminOriginator])
  useEffect(() => { setLastRequests(null); return subscribePaymentRequests(setLastRequests) }, [wallet, chain])
  const count = requestsFor(lastRequests, identity, chain)
  return { count, items: count && Array.isArray(lastRequests?.items) ? lastRequests.items.slice(0, count) : [] }
}
