import { useEffect, useRef, useState } from 'react'
import { beginUserWalletOperation as beginOperation } from '../../../services/httpBridgeSession'
import type { WalletInterface } from '@bsv/sdk'

/** The opt-in development bundle uses this account's existing signer and storage. */
export default function LocalEpicInvoice({
  wallet,
  originator
}: {
  wallet: WalletInterface
  originator: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let dispose: (() => void) | undefined
    const root = ref.current
    const path = '/epic-local/panel.js'
    setError('')
    void import(/* @vite-ignore */ path)
      .then(async (module) => {
        if (!active || !root) return
        const stop = await module.mount(root, {
          wallet,
          originator,
          role: 'payer',
          beginOperation,
          isCurrent: () => active
        })
        if (!active) stop()
        else dispose = stop
      })
      .catch(() => {
        if (active)
          setError('The local EPIC panel is unavailable. Run its local link command and reload.')
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [wallet, originator])
  return (
    <section aria-label="EPIC fixed-key invoice">
      <div ref={ref} />
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
