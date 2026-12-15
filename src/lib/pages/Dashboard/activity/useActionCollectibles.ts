/**
 * The collectible each action on screen moved (activityCollectibles.ts), for activity lists and
 * the details sheet. Every list shares one session store, so Home and Activity never read the
 * same transaction twice, and what the details sheet learns shows on the row too.
 */
import { useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import type { WalletAction, WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { actionCollectibles, type ActionCollectible } from './activityCollectibles'

/** Per wallet and network: another profile's or network's transactions are never mixed in. */
export function useCollectiblesScope(): string {
  const { chain, activeProfile } = useContext(WalletContext)
  return `${activeProfile?.identityKey ?? ''}:${chain}`
}

const useStoreVersion = () => useSyncExternalStore(actionCollectibles.subscribe, actionCollectibles.version)

/**
 * Reads, in one batch, the collectibles of the labelled actions in `actions` not known yet, and
 * returns a lookup by txid: the collectible, null when it moved none, undefined while not known.
 */
export function useActionCollectibles(actions: Array<Pick<WalletAction, 'txid' | 'labels'>>): (txid: string | undefined) => ActionCollectible | null | undefined {
  const { managers, adminOriginator, switchingNetwork } = useContext(WalletContext)
  const wallet = managers.permissionsManager as Pick<WalletInterface, 'listActions'> | undefined
  const scope = useCollectiblesScope()
  const version = useStoreVersion()
  useEffect(() => {
    if (!wallet || switchingNetwork || !actions.length) return
    void actionCollectibles.resolve(wallet, adminOriginator, scope, actions)
  }, [wallet, adminOriginator, scope, actions, switchingNetwork])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((txid: string | undefined) => actionCollectibles.get(scope, txid), [scope, version])
}

/** What one action moved, as far as the store knows (it re-renders when that changes). */
export function useStoredCollectible(txid: string | undefined): ActionCollectible | null | undefined {
  const scope = useCollectiblesScope()
  useStoreVersion()
  return actionCollectibles.get(scope, txid)
}
