import React, { useCallback, useLayoutEffect, useRef } from 'react'
import { Box } from '@mui/material'
import { useEventCallback } from '@mui/material/utils'
import type { Transaction, WalletInterface } from '@bsv/sdk'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import { COLOR_TTN_BRIDGE, colorFetch, epicColorFetch } from '../../../../../integrations/color-ttn/bridge'
import { createColorProvider } from '../../../../../integrations/color-ttn/provider'
import { settleTtn } from '../../../../../integrations/color-ttn/settlement'
import { readHistory } from '../../../../../integrations/color-ttn/receipt'
import EpicColorPanel from '../../../../../integrations/color-ttn/EpicColorPanel'

type Props = {
  identity: string
  originator: string
  wallet: WalletInterface
  colorWallet: WalletInterface
  readIssuanceRate: () => Promise<number | undefined>
  confirmIssuance: (limit: number, paid: number) => Promise<boolean>
}

export default function TtnTokenInvoice({
  identity,
  wallet,
  colorWallet,
  originator,
  readIssuanceRate,
  confirmIssuance
}: Props) {
  // Keep the current invoice mounted while the native approval sheet is open.
  const requestApproval = useEventCallback(confirmIssuance)
  const currentRate = useEventCallback(readIssuanceRate)
  const settlePayment = useCallback(
    async (key: string, asset: string, tx: Transaction) => {
      if (key !== identity) throw Error('Return to the issuing TTN wallet.')
      await settleTtn(key, createColorProvider(COLOR_TTN_BRIDGE), asset, tx)
    },
    [identity]
  )

  // Expanding the payer and asset details moves the focused action without a
  // new focus event. Reveal just that control, leaving the backup reminder up.
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = panel.current
    if (!root) return
    const reveal = () => {
      root.querySelector<HTMLElement>(':focus')?.scrollIntoView({ block: 'nearest' })
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(root)
    window.addEventListener('resize', reveal)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', reveal)
    }
  }, [])

  return (
    <Box ref={panel} sx={{
      '& :is(button, select, summary)': {
        scrollMarginTop: '88px',
        scrollMarginBottom: 'calc(var(--announcement-height, 0px) + 16px)'
      },
      '@media (max-height: 640px)': {
        '& .epic-color-test': { p: 2, gap: 1.25 }
      }
    }}>
      <EpicColorPanel
        role="issuer"
        wallet={wallet}
        colorWallet={colorWallet}
        overlayUrl={COLOR_TTN_BRIDGE}
        fetcher={colorFetch}
        epicFetch={epicColorFetch}
        originator={originator}
        beginOperation={beginUserWalletOperation}
        issuanceHistory={readHistory}
        readIssuanceRate={currentRate}
        confirmIssuance={requestApproval}
        settlePayment={settlePayment}
      />
    </Box>
  )
}
