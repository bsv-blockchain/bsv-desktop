/**
 * The open wallet as the settings file needs it: who it is (identity, network, profile) and the
 * wallet that locks and unlocks the file, with the admin originator (no app can ask for that key).
 */
import { useContext, useMemo } from 'react'
import { Utils } from '@bsv/sdk'
import { WalletContext } from '../../WalletContext'
import type { LocalDataScope, LocalDataWallet } from '../../services/localData'

export interface LocalDataWalletState {
  scope: LocalDataScope | null
  wallet: LocalDataWallet | null
  originator: string
}

export function useLocalDataWallet (): LocalDataWalletState {
  const { managers, adminOriginator, activeProfile, chain } = useContext(WalletContext)
  const wallet = (managers?.permissionsManager as unknown as LocalDataWallet | undefined) ?? null
  const scope = useMemo<LocalDataScope | null>(() => {
    if (!activeProfile?.identityKey) return null
    let profileId: string | undefined
    try { profileId = activeProfile.id?.length ? Utils.toBase64(activeProfile.id) : undefined } catch { profileId = undefined }
    return { identityKey: activeProfile.identityKey, chain, profileId }
  }, [activeProfile, chain])
  return { scope, wallet, originator: adminOriginator }
}
