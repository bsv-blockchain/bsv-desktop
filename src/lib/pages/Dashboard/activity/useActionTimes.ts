/**
 * When each loaded action was made, for the day headings and the CSV's Date column.
 *
 * The list itself comes from useWalletOverview, whose listActions call doesn't ask for times.
 * This asks once more for the same newest actions with the BRC-114 time label, which makes the
 * wallet add "action time <ms>" to each (wallet-toolbox's listActions). Times never change, so
 * they are kept per wallet and network, and asked again only when an action not seen before
 * shows up (a new payment, Load more).
 *
 * A wallet whose storage doesn't know the label (an older remote storage server) finds nothing
 * for it, or refuses it: then there are no times and the list simply isn't grouped.
 */
import { useContext, useEffect, useRef, useState } from 'react'
import type { WalletAction, WalletInterface } from '@bsv/sdk'
import { WalletContext } from '../../../WalletContext'
import { readActionTimes } from './readActionTimes'

export { readActionTimes }

const NONE: ReadonlyMap<string, number> = new Map()

export function useActionTimes(actions: WalletAction[]): ReadonlyMap<string, number> {
  const { managers, adminOriginator, chain, activeProfile } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const scope = `${chain}:${activeProfile?.identityKey ?? ''}`
  const [state, setState] = useState<{ scope: string; times: ReadonlyMap<string, number> }>({ scope, times: NONE })
  const asked = useRef<{ scope: string; wallet?: object; txids: Set<string> }>({ scope, txids: new Set() })
  const current = useRef(scope)
  current.current = scope

  useEffect(() => {
    if (!wallet || !actions.length) return
    if (asked.current.scope !== scope || asked.current.wallet !== wallet) asked.current = { scope, wallet, txids: new Set() }
    const seen = asked.current.txids
    const fresh = actions.filter(action => action.txid && !seen.has(action.txid)).map(action => action.txid)
    if (!fresh.length) return
    fresh.forEach(txid => seen.add(txid))
    // Not cancelled when the list changes (a refresh): what was read is still right for these txids.
    readActionTimes(wallet, adminOriginator, actions.length)
      .then(found => {
        if (current.current !== scope || !found.size) return
        setState(prev => ({ scope, times: new Map([...(prev.scope === scope ? prev.times : NONE), ...found]) }))
      })
      .catch(() => { fresh.forEach(txid => seen.delete(txid)) /* no times: the list stays ungrouped */ })
  }, [wallet, adminOriginator, scope, actions])

  return state.scope === scope ? state.times : NONE
}
