import React, { useCallback } from 'react'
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

  return (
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
  )
}
