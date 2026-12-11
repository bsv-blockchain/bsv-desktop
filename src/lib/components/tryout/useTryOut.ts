/**
 * Is the open wallet a try-out wallet (opened with "Try out BSV Browser first") that isn't backed
 * up yet? And is it on test coins? Updates when a backup is recorded.
 */
import { useContext, useEffect, useState } from 'react'

import { WalletContext } from '../../WalletContext'
import { getWalletBackupTime, WALLET_BACKED_UP_EVENT } from '../../services/walletCheck/backupMarker'
import { isTryOutWallet } from '../../services/walletCheck/tryOutMarker'

export const FAUCET_URL = 'https://bsvblockchain.com/faucet'

export function useTryOut(): { tryOut: boolean; testCoins: boolean } {
  const { activeProfile, chain } = useContext(WalletContext)
  const read = () => isTryOutWallet(activeProfile?.id) && !(activeProfile?.id?.length && getWalletBackupTime(activeProfile.id))
  const [tryOut, setTryOut] = useState(read)
  useEffect(() => {
    setTryOut(read())
    const changed = () => setTryOut(read())
    window.addEventListener(WALLET_BACKED_UP_EVENT, changed)
    return () => window.removeEventListener(WALLET_BACKED_UP_EVENT, changed)
  }, [activeProfile?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return { tryOut, testCoins: tryOut && chain !== 'main' }
}
