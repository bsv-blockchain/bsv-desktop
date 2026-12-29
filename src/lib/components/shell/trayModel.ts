/**
 * What TraySync sends the tray menu, worked out without React so it can be tested: the waiting
 * approvals and payment requests by name, the latest actions, the apps to open, the network status
 * and the actions the menu sends back (`tray:action`). Amounts are formatted here and left out
 * while the balance is hidden; nothing secret ever goes to the menu.
 */
import { activityState } from '../../pages/Dashboard/activity/activityModel'
import { appLabel, senderLabel, type ApprovalKind } from '../../utils/osNotifications'
import type { TrayActionRequest, TrayWalletState } from '../../../global'

export type TrayWaiting = NonNullable<TrayWalletState['waiting']>[number]
export type TrayRecent = NonNullable<TrayWalletState['recent']>[number]

/** Most urgent first: spending, then the rest of the approvals. */
const APPROVAL_ORDER: ApprovalKind[] = ['spending', 'group', 'counterparty', 'certificate', 'protocol', 'basket']

/**
 * Up to `max` waiting items: approvals first (they hold an app up), then payment requests.
 * "peck.shop wants to spend 500 sats", "Alice asks for 2,000 sats".
 */
export function waitingItems(options: {
  queues: Partial<Record<ApprovalKind, readonly any[] | undefined>>
  requests: readonly { sender: string; amount: number }[]
  nameOf: (identityKey: string) => string
  format: (sats: number) => string
  hidden: boolean
  max?: number
}): TrayWaiting[] {
  const { queues, requests, nameOf, format, hidden, max = 5 } = options
  const out: TrayWaiting[] = []
  for (const kind of APPROVAL_ORDER) {
    for (const request of queues[kind] ?? []) {
      if (out.length >= max) return out
      if (!request) continue
      const who = appLabel(request.originator)
      const amount = Number(request.authorizationAmount)
      if (kind === 'spending' && Number.isSafeInteger(amount) && amount > 0) out.push({ kind: 'spend', who, ...(hidden ? {} : { amount: format(amount) }) })
      else if (kind === 'spending') out.push({ kind: 'spend', who })
      else out.push({ kind: 'access', who })
    }
  }
  for (const request of requests) {
    if (out.length >= max) break
    if (!request || typeof request.sender !== 'string') continue
    const amount = Number(request.amount)
    out.push({ kind: 'request', who: nameOf(request.sender), ...(!hidden && Number.isSafeInteger(amount) && amount > 0 ? { amount: format(amount) } : {}) })
  }
  return out
}

/** A requester's name: a saved contact, else a short key. */
export function requesterName(identityKey: string, contactName?: string): string {
  return senderLabel(identityKey, contactName)
}

/** The latest actions for the menu's Activity submenu: "+1,200 sats · Alice · 2 h", pending marked. */
export function recentItems(actions: readonly { txid?: string; satoshis: number; status: string }[], options: {
  who: (action: any) => string
  timeOf: (action: any) => number | undefined
  format: (sats: number) => string
  hidden: boolean
  max?: number
}): TrayRecent[] {
  const { who, timeOf, format, hidden, max = 5 } = options
  return actions.filter(action => typeof action.txid === 'string' && /^[0-9a-f]{64}$/i.test(action.txid)).slice(0, max).map(action => {
    const sats = Number(action.satoshis) || 0
    const amount = hidden ? undefined : `${sats > 0 ? '+' : sats < 0 ? '−' : ''}${format(Math.abs(sats))}`
    const at = timeOf(action)
    return {
      txid: action.txid!,
      ...(amount ? { amount } : {}),
      ...(who(action) ? { who: who(action) } : {}),
      ...(at ? { at } : {}),
      pending: activityState(action.status) === 'pending',
    }
  })
}

/** An app's address to open in the browser: its domain over https, or its own http(s) URL. */
export function appUrl(domain: unknown): string | undefined {
  if (typeof domain !== 'string' || !domain.trim()) return undefined
  const value = /^https?:\/\//i.test(domain.trim()) ? domain.trim() : `https://${domain.trim()}`
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username || url.password) return undefined
    return url.href
  } catch { return undefined }
}

/** Why the last read failed, for the status line: no connection, or the network didn't answer. */
export function errorKindOf(error: string, online: boolean): TrayWalletState['errorKind'] {
  if (!online) return 'offline'
  return error ? 'unreachable' : undefined
}

export type { TrayActionRequest }

/** A tray request, checked: only these three, with a value of the right shape. */
export function parseTrayAction(request: unknown): TrayActionRequest | null {
  if (!request || typeof request !== 'object') return null
  const { action, value } = request as { action?: unknown; value?: unknown }
  if (action === 'hide-balance' && typeof value === 'boolean') return { action, value }
  if (action === 'mute' && (value === '1h' || value === 'tomorrow' || value === 'off')) return { action, value }
  if (action === 'switch-profile' && typeof value === 'string' && /^\d{1,3}(,\d{1,3}){0,63}$/.test(value)) return { action, value }
  return null
}

/** A profile's id as the tray carries it (and as profileCommandId ends): its numbers joined with commas. */
export const trayProfileId = (id: readonly number[]) => id.join(',')
