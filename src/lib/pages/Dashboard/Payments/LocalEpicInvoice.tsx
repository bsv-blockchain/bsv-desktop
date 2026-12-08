import { Alert, Box } from '@mui/material'
import { useEffect, useRef, useState } from 'react'
import { beginUserWalletOperation as beginOperation } from '../../../services/httpBridgeSession'
import type { WalletInterface } from '@bsv/sdk'

// Load the current linked build once per development page, including after hot reload.
// An absolute URL keeps Vite from treating this generated public asset as source.
const panelUrl = new URL('/epic-local/panel.js?v=' + Date.now(), window.location.origin).href

/** The opt-in development bundle uses this account's existing signer and storage. */
export default function LocalEpicInvoice({
  wallet,
  originator,
  role
}: {
  wallet: WalletInterface
  originator: string
  role: 'issuer' | 'payer'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let dispose: (() => void) | undefined
    const root = ref.current
    setError('')
    void import(/* @vite-ignore */ panelUrl)
      .then(async (module) => {
        if (!active || !root) return
        const stop = await module.mount(root, {
          wallet,
          originator,
          role,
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
  }, [wallet, originator, role])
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
