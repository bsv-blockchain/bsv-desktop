/**
 * Reads when each of the newest `count` actions was made, by asking listActions with the BRC-114
 * time label (the wallet then adds "action time <ms>" to each). Same window as
 * utils/walletOverview.ts readRecentActions: the newest `count`, in pages of at most 1000.
 * Kept free of React so it can be tested.
 */
import type { WalletAction, WalletInterface } from '@bsv/sdk'
import { ACTION_TIME_QUERY_LABEL, actionTimeOf } from './activityModel'

/** Times (ms) by txid for the newest `count` actions, in pages of at most 1000. */
export async function readActionTimes(wallet: Pick<WalletInterface, 'listActions'>, originator: string, count: number): Promise<Map<string, number>> {
  const times = new Map<string, number>()
  const want = Math.max(1, Math.floor(count))
  const pageSize = Math.min(1000, want)
  const ask = (limit: number, offset: number) => wallet.listActions({ labels: [ACTION_TIME_QUERY_LABEL], includeLabels: true, limit, offset }, originator)
  const take = (actions: WalletAction[]) => { for (const action of actions) { const time = actionTimeOf(action); if (action.txid && time !== undefined) times.set(action.txid, time) } }
  const first = await ask(pageSize, 0)
  const total = first.totalActions
  let offset = Math.max(0, total - want)
  while (offset < total) {
    const page = offset === 0 ? first : await ask(Math.min(pageSize, total - offset), offset)
    if (!page.actions.length) break
    take(page.actions)
    offset += page.actions.length
  }
  return times
}
