/**
 * Everything this wallet has spent since it started: the figure Home's balance card shows when
 * you tap the balance (tap again for the balance).
 *
 * Spent = what left the wallet: every action whose net is negative (payments out, and the network
 * fees with them; an app's spending too), counted once it has gone (completed, waiting for its
 * proof, or still being sent). Failed actions never spent anything, and ones not yet signed or
 * held back (nosend) haven't yet. Money received isn't netted off: this is spending, not change.
 *
 * Read from every action, in pages of 1000 (Home only loads the newest few), asking with the
 * BRC-114 time label so the oldest action's time says since when. Kept free of React so it can
 * be tested; useTotalSpent.ts reads it for the card.
 */
import type { ActionStatus, WalletAction, WalletInterface } from '@bsv/sdk'
import { ACTION_TIME_QUERY_LABEL, actionTimeOf } from '../activity/activityModel'

const GONE: ReadonlySet<ActionStatus | string> = new Set(['completed', 'unproven', 'sending'])
const PAGE = 1000

export interface TotalSpent {
  /** satoshis spent, all time */
  spent: number
  /** when the oldest action was made (ms), when the wallet says */
  since?: number
}

/** What these actions spent (satoshis). */
export function spentOf(actions: Pick<WalletAction, 'satoshis' | 'status'>[]): number {
  let spent = 0
  for (const action of actions) if (action.satoshis < 0 && GONE.has(action.status)) spent -= action.satoshis
  return spent
}

/** The total over every action in the wallet, and since when. */
export async function readTotalSpent(wallet: Pick<WalletInterface, 'listActions'>, originator: string): Promise<TotalSpent> {
  let spent = 0
  let since: number | undefined
  let offset = 0
  for (;;) {
    const page = await wallet.listActions({ labels: [ACTION_TIME_QUERY_LABEL], includeLabels: true, limit: PAGE, offset }, originator)
    spent += spentOf(page.actions)
    for (const action of page.actions) {
      const time = actionTimeOf(action)
      if (time !== undefined && (since === undefined || time < since)) since = time
    }
    offset += page.actions.length
    if (!page.actions.length || offset >= page.totalActions) break
  }
  return { spent, since }
}
