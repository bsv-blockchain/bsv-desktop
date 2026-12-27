import { identonym } from '../../../components/sigil/identityDisplay'
/**
 * Pay as steps (after Phantom's send and Rabby's staged send): Who → How much → Review → Sent,
 * all in the one panel. Kept pure so the routing can be tested without a DOM.
 *
 * The step lives in the URL (`?tab=send&step=who|amount|review|sent`, written with
 * history.replace), but a step is only shown once what it needs exists: a link to `step=review`
 * with nothing to review opens the step before it. Links that fill Pay in (`?to=`, `&amount=`,
 * `?scan=1`, `?from=`) land on the step that comes next for what they carry.
 */
import { type Contact, matchesContact, sameRecipient, sortContacts } from '../Contacts/contactsModel'
import { validAmount } from './paymentProtocol'
import type { RecentRecipient } from './recentRecipients'

export type PayStep = 'who' | 'amount' | 'review' | 'sent'
export const PAY_STEPS: readonly PayStep[] = ['who', 'amount', 'review', 'sent']

export const parsePayStep = (value: string | null | undefined): PayStep | null => PAY_STEPS.includes(value as PayStep) ? value as PayStep : null

/** 1-based, for "Step 2 of 4". */
export const stepNumber = (step: PayStep) => PAY_STEPS.indexOf(step) + 1

/** The query string for a Payments tab, with Pay's step. */
export const paymentsSearch = (tab: 'send' | 'receive', step: PayStep = 'who') => tab === 'send' ? `?tab=send&step=${step}` : '?tab=receive'

/** Where a link into Payments lands, or null when it carries nothing to fill in. */
export interface PayLanding {
  tab: 'send' | 'receive'
  step: PayStep
  /** open the code scanner */
  scan: boolean
  to?: string
  /** a fixed amount from the link */
  amount?: number
  /** `amount=max`: the most this wallet can send, worked out as Max does (then the amount step shows it) */
  max: boolean
  /** a payment request to this person (Get paid) */
  from?: string
}

export function landingFromParams(params: URLSearchParams): PayLanding | null {
  if (params.get('scan')) return { tab: 'send', step: 'who', scan: true, max: false }
  const to = params.get('to')?.trim() || '', from = params.get('from')?.trim() || ''
  if (from && !to) return { tab: 'receive', step: 'who', scan: false, max: false, from }
  if (!to) return null
  const raw = params.get('amount')
  const also = from ? { from } : {}
  if (raw === 'max') return { tab: 'send', step: 'amount', scan: false, to, max: true, ...also }
  const amount = raw !== null && /^\d+$/.test(raw) ? Number(raw) : NaN
  return validAmount(amount)
    ? { tab: 'send', step: 'review', scan: false, to, amount, max: false, ...also }
    : { tab: 'send', step: 'amount', scan: false, to, max: false, ...also }
}

/** The step that can be shown: one whose needs are met, else the nearest one before it. */
export function clampStep(step: PayStep, have: { target: boolean; review: boolean; sent: boolean }): PayStep {
  if (step === 'sent' && have.sent) return 'sent'
  if ((step === 'review' || step === 'sent') && have.review) return 'review'
  if (step !== 'who' && have.target) return 'amount'
  return 'who'
}

/** Where Back (and Escape) goes from a step; null where there is no Back. A payment request's review goes back to the start. */
export function previousStep(step: PayStep, o: { fromRequest?: boolean } = {}): PayStep | null {
  if (step === 'amount') return 'who'
  if (step === 'review') return o.fromRequest ? 'who' : 'amount'
  return null
}

/**
 * After a recipient is chosen on step 1. Someone picked from a list goes straight on; a pasted,
 * typed or scanned value with a warning (a look-alike or a new address) stays on step 1 so the
 * warning is read before Continue. A link that carries its amount goes straight to the review.
 */
export function afterChoosing(o: { hasAmount: boolean; warn: boolean }): PayStep {
  if (o.warn) return 'who'
  return o.hasAmount ? 'review' : 'amount'
}

export const QUICK_AMOUNTS = [1_000, 10_000, 100_000] as const

/** Quick-amount chips on step 2: this person's last amount first (when there is one), then the presets. */
export function quickAmounts(last: number | null | undefined, presets: readonly number[] = QUICK_AMOUNTS): { sats: number; last: boolean }[] {
  const out: { sats: number; last: boolean }[] = []
  if (validAmount(last)) out.push({ sats: last, last: true })
  for (const sats of presets) if (validAmount(sats) && !out.some(row => row.sats === sats)) out.push({ sats, last: false })
  return out
}

/** "2 hours ago", "yesterday", in the app's language (Intl.RelativeTimeFormat); English when the language isn't known. */
export function relativeTime(at: number, now: number, locale?: string): string {
  const seconds = Math.round((at - now) / 1000)
  const abs = Math.abs(seconds)
  const [value, unit]: [number, Intl.RelativeTimeFormatUnit] =
    abs < 60 ? [0, 'second']
      : abs < 3600 ? [Math.round(seconds / 60), 'minute']
        : abs < 86_400 ? [Math.round(seconds / 3600), 'hour']
          : abs < 7 * 86_400 ? [Math.round(seconds / 86_400), 'day']
            : abs < 30 * 86_400 ? [Math.round(seconds / (7 * 86_400)), 'week']
              : abs < 365 * 86_400 ? [Math.round(seconds / (30 * 86_400)), 'month']
                : [Math.round(seconds / (365 * 86_400)), 'year']
  let format: Intl.RelativeTimeFormat
  try { format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }) } catch { format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) }
  return format.format(value, unit)
}

/** A row in step 1's lists: who, and what the page shows for them. */
export interface WhoRow {
  recipient: string
  kind: 'identity' | 'address'
  /** the name to show ('' when there is none; the page then shows the short key) */
  name: string
  photo?: string
  lastAmount?: number
  lastPaidAt?: number
}

/**
 * Step 1's visible lists, filtered by what is typed: favourites (as faces), recent people (paid
 * from this device), then the other contacts. Nobody shows twice: a favourite is not repeated in
 * Recent or Contacts, and someone in Recent is not repeated in Contacts.
 */
export function whoLists(contacts: Contact[], recents: RecentRecipient[], query = '', o: { favourites?: number; recents?: number; contacts?: number; locale?: string } = {}): { favourites: WhoRow[]; recents: WhoRow[]; contacts: WhoRow[] } {
  const matching = sortContacts(contacts.filter(contact => matchesContact(contact, query)), o.locale)
  const needle = query.trim().toLowerCase()
  const favourites = matching.filter(contact => contact.favourite).slice(0, o.favourites ?? 8)
  const isFavourite = (recipient: string) => contacts.some(contact => contact.favourite && sameRecipient(contact.recipient, recipient))
  const contactFor = (recipient: string) => contacts.find(contact => sameRecipient(contact.recipient, recipient))
  const recent = recents
    .filter(row => !isFavourite(row.recipient))
    .filter(row => {
      if (!needle) return true
      const contact = contactFor(row.recipient)
      return contact ? matchesContact(contact, query) : identonym(row.recipient).includes(needle) || row.name.toLowerCase().includes(needle) || row.recipient.toLowerCase().includes(needle)
    })
    .slice(0, o.recents ?? 5)
  const others = matching.filter(contact => !contact.favourite && !recent.some(row => sameRecipient(row.recipient, contact.recipient))).slice(0, o.contacts ?? 30)
  const fromContact = (contact: Contact): WhoRow => ({ recipient: contact.recipient, kind: contact.kind, name: contact.name, ...(contact.avatarURL ? { photo: contact.avatarURL } : {}) })
  return {
    favourites: favourites.map(fromContact),
    recents: recent.map(row => {
      const contact = contactFor(row.recipient)
      return { recipient: row.recipient, kind: row.kind, name: contact?.name || row.name, ...(contact?.avatarURL ? { photo: contact.avatarURL } : {}), lastAmount: row.lastAmount, lastPaidAt: row.lastPaidAt }
    }),
    contacts: others.map(fromContact),
  }
}
