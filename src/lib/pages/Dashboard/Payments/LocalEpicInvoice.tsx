import { Alert, Box } from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import { beginUserWalletOperation as beginOperation } from '../../../services/httpBridgeSession'
import type { WalletInterface } from '@bsv/sdk'

/** The opt-in development bundle uses this account's existing signer and storage. */
export default function LocalEpicInvoice({
  wallet,
  originator,
  identity,
  role
}: {
  wallet: WalletInterface
  originator: string
  identity: string
  role: 'issuer' | 'payer'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let dispose: (() => void) | undefined
    const root = ref.current
    setError('')
    // Resolve only on the opted-in dev server. Packaged Electron runs on file://.
    const panelUrl = new URL('/epic-local/panel.js', window.location.href).href
    void import(/* @vite-ignore */ panelUrl)
      .then(async (module) => {
        if (!active || !root) return
        const stop = await module.mount(root, {
          wallet,
          originator,
          expectedIdentity: identity,
          role,
          beginOperation,
          onBalanceChange: () => window.dispatchEvent(new CustomEvent('balance-changed')),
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
  }, [wallet, originator, identity, role])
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
