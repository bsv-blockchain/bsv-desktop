import type { WalletPermissionsManager, ActionCost } from '@bsv/wallet-toolbox-client'
import { beginUserWalletOperation } from './httpBridgeSession'

type Kind = 'revoke' | 'payment'
export interface DebitRequest {
  kind: Kind
  cost: Readonly<ActionCost>
  recipient: string
  count?: number
}

type Manager = WalletPermissionsManager
type Review = (manager: Manager, details: DebitRequest) => Promise<boolean>
type Current = (manager: Manager) => boolean
interface Decision extends DebitRequest {
  manager: Manager
  answer: (accepted: boolean) => void
}

let decision: Decision | undefined
const listeners = new Set<() => void>()
export const currentReview = () => decision
export function subscribeReview(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const requestReview: Review = (manager, details) => {
  if (decision || !listeners.size) return Promise.resolve(false)
  return new Promise(resolve => {
    const pending = { ...details, manager, answer(accepted: boolean) {
      if (decision !== pending) return
      clearTimeout(timer)
      decision = undefined
      listeners.forEach(listener => listener())
      resolve(accepted)
    } }
    const timer = setTimeout(() => pending.answer(false), 120_000)
    decision = pending
    listeners.forEach(listener => listener())
  })
}

export class AccessChangeCancelled extends Error {
  constructor() { super('Cancelled before changing access.') }
}

// Install once on the manager used by every access page, including individual
// grants. Never fall back to the Toolbox unreviewed best-effort split.
export function reviewRevocations(manager: Manager, current: Current, ask: Review = requestReview) {
  const submit = manager.revokePermissions?.bind(manager) as Manager['revokePermissions']
  let busy = false
  manager.revokePermission = async token => { await manager.revokePermissions([token]) }
  manager.revokePermissions = async tokens => {
    if (!tokens.length) return []
    if (busy || decision || !current(manager)) throw Error('Finish the current wallet action first.')
    if (!submit || typeof manager.signReviewedAction !== 'function') throw Error('An updated wallet is required to change access.')
    const selected = structuredClone(tokens)
    const recipient = selected[0].originator
    const outpoint = (token: typeof selected[number]) => token.txid + '.' + token.outputIndex
    const expected = new Set(selected.map(outpoint))
    if (!recipient || selected.some(token => token.originator !== recipient) || expected.size !== selected.length) {
      throw Error('Refresh permissions and select one app.')
    }
    if (selected.length > 15) throw Error('Select up to 15 permissions in Manage access.')
    const release = beginUserWalletOperation()
    busy = true
    let asked = false
    let approved: Readonly<ActionCost> | undefined
    let submitted = false
    try {
      const revoked = await submit(selected, {
        async confirm(cost) {
          if (asked || !current(manager) || !Object.isFrozen(cost) || !cost.reference || !Number.isSafeInteger(cost.total)) return false
          asked = true
          if (await ask(manager, { kind: 'revoke', cost, recipient, count: selected.length }) !== true || !current(manager)) return false
          approved = cost
          return true
        },
        async beforeSubmit(cost) {
          if (!approved || submitted || approved !== cost || !current(manager)) return false
          submitted = true
          return true
        }
      })
      if (!submitted || revoked.length !== expected.size || revoked.some(token => !expected.delete(outpoint(token)))) {
        throw Error('Could not verify that access changed.')
      }
      return revoked
    } catch (error) {
      if (asked && !approved && (error as { code?: string })?.code === 'PERMISSION_ACTION_CANCELLED') throw new AccessChangeCancelled()
      throw error
    } finally {
      busy = false
      release()
    }
  }
}
