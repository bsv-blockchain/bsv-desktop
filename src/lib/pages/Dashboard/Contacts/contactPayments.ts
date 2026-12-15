/**
 * The payments between this wallet and one contact, found by the labels the wallet writes, and
 * what they add up to. Kept free of React so it can be tested.
 *
 *   sent      identity payments carry the person's key; address payments `to-address:<hex>`
 *             (older ones the lower-cased address), both written by the Pay form
 *   received  address payments received here carry `from-address:<hex>` (the payer's address,
 *             Payments/AddressReceive.tsx). Payments from a person (message box or direct)
 *             carry no label naming the sender (only "peerpay"), so for people only what was
 *             sent can be found.
 */
import type { WalletAction, WalletInterface } from '@bsv/sdk'
import { fromAddressLabel, toAddressLabel } from '../../../components/sigil/sigilModel'
import { activityDirection, activityState, ACTION_TIME_QUERY_LABEL } from '../activity/activityModel'
import type { Contact } from './contactsModel'

/** How many of the newest payments the contact sheet reads. */
export const CONTACT_PAYMENTS_LIMIT = 25

/** The labels a payment to them carries: their key, or for an address its hex label (and the older lower-cased form). */
export function sentLabels(contact: Pick<Contact, 'kind' | 'recipient'>): string[] {
  if (contact.kind === 'identity') return [contact.recipient.toLowerCase()]
  try { return [toAddressLabel(contact.recipient), `to-address:${contact.recipient}`] } catch { return [`to-address:${contact.recipient}`] }
}

/** The labels a payment from them carries: only addresses record who paid. */
export function receivedLabels(contact: Pick<Contact, 'kind' | 'recipient'>): string[] {
  if (contact.kind === 'identity') return []
  try { return [fromAddressLabel(contact.recipient)] } catch { return [] }
}

/** Whether payments from this contact can be found at all. */
export const canFindReceived = (contact: Pick<Contact, 'kind'>) => contact.kind === 'address'

export interface ContactTotals { sent: number; received: number; payments: number }

/** What went out to them and came in from them; payments that didn't go through don't count. */
export function contactTotals(actions: Pick<WalletAction, 'satoshis' | 'status'>[]): ContactTotals {
  let sent = 0, received = 0, payments = 0
  for (const action of actions) {
    if (activityState(action.status) === 'failed') continue
    const direction = activityDirection(action)
    if (direction === 'out') { sent += -action.satoshis; payments++ }
    else if (direction === 'in') { received += action.satoshis; payments++ }
  }
  return { sent, received, payments }
}

export interface ContactPayments {
  /** newest first */
  actions: WalletAction[]
  /** how many payments the wallet has with them in all */
  total: number
  /** true when there are more than were read */
  capped: boolean
}

/**
 * The newest `limit` payments carrying any of `labels`, newest first. listActions lists oldest
 * first, so when there are more, the newest are read from the end. Each action also carries
 * when it was made (the BRC-114 time label), which the details sheet uses to read its fee; a
 * wallet that refuses the time label is asked again without it.
 */
export async function readContactPayments(wallet: Pick<WalletInterface, 'listActions'>, originator: string, labels: string[], limit = CONTACT_PAYMENTS_LIMIT): Promise<ContactPayments> {
  if (!labels.length) return { actions: [], total: 0, capped: false }
  const ask = (withTime: boolean, offset: number) => wallet.listActions({ labels: withTime ? [ACTION_TIME_QUERY_LABEL, ...labels] : labels, labelQueryMode: 'any', includeLabels: true, limit, offset }, originator)
  let withTime = true
  let first
  try { first = await ask(true, 0) } catch { withTime = false; first = await ask(false, 0) }
  const total = Math.max(first.totalActions, first.actions.length)
  const page = total > limit ? await ask(withTime, total - limit) : first
  return { actions: [...page.actions].reverse(), total, capped: total > page.actions.length }
}
