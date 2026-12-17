import { Alert, Box } from '@mui/material'
import { useEventCallback } from '@mui/material/utils'
import { useEffect, useRef, useState } from 'react'
import { beginUserWalletOperation as beginOperation } from '../../../services/httpBridgeSession'
import type { WalletInterface } from '@bsv/sdk'

/** The opt-in EPIC panel uses the selected wallet's signer and payment checks. */
export default function LocalEpicInvoice({
  wallet,
  originator,
  identity,
  confirmPayment,
  confirmIssuance,
  role
}: {
  wallet: WalletInterface
  originator: string
  identity: string
  confirmPayment: (request: { satoshis: number }) => Promise<boolean>
  confirmIssuance: () => Promise<boolean>
  role: 'issuer' | 'payer'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  // Opening the auth sheet re-renders Payments. Keep the review mounted while it is open.
  const requestApproval = useEventCallback(confirmPayment)
  const requestIssuance = useEventCallback(confirmIssuance)
  useEffect(() => {
    let active = true
    let dispose: (() => void) | undefined
    const root = ref.current
    setError('')
    // Vite resolves the checked-in source and this wallet's locked npm dependencies.
    void import('../../../../../integrations/epic-fixed-invoice/panel.mjs')
      .then((module) => {
        if (!active || !root) return
        if (module.paymentAuthVersion !== 2) throw new Error('Incompatible EPIC panel.')
        dispose = module.mount(root, {
          wallet,
          originator,
          expectedIdentity: identity,
          role,
          beginOperation,
          confirmPayment: requestApproval,
          confirmIssuance: requestIssuance,
          onBalanceChange: () => window.dispatchEvent(new CustomEvent('balance-changed')),
          isCurrent: () => active
        })
      })
      .catch(() => {
        if (active) setError('Could not load EPIC invoices. Reload the wallet to try again.')
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [wallet, originator, identity, requestApproval, requestIssuance, role])
  return (
    <Box
      component="section"
      aria-label="EPIC fixed-key invoice"
      sx={(theme) => ({
        '--epic-text': theme.palette.text.primary,
        '--epic-paper': theme.palette.background.paper,
        '--epic-muted': theme.palette.text.secondary,
        '--epic-divider': theme.palette.divider,
        '--epic-accent': theme.palette.primary.main,
        '--epic-on-accent': theme.palette.primary.contrastText,
        '--epic-error': theme.palette.error.main
      })}
    >
      <div ref={ref} />
      {error && <Alert severity="error">{error}</Alert>}
    </Box>
  )
}
