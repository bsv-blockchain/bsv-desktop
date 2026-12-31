import { PublicKey, Utils } from '@bsv/sdk'
import { CODE_PREFIX, decodeCode } from '@bsv/webrtpay'
// The global i18next instance, set up by the app's i18n module; not imported here so this stays testable.
import i18n from 'i18next'

/**
 * A message people read, in the app's language. Where i18n isn't set up (tests), the English
 * text with its {{values}} filled in, which is also the `en` translation.
 */
export function say(key: string, english: string, values?: Record<string, string | number>): string {
  const text = i18n.isInitialized ? i18n.t(key, values ?? {}) : undefined
  if (typeof text === 'string' && text && text !== key) return text
  return english.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))
}

export const MAX_PAYMENT_SATS = 2_100_000_000_000_000
export const validAmount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_PAYMENT_SATS

export function identityKey(value: string): string {
  const key = value.trim().toLowerCase()
  if (!/^(02|03)[0-9a-f]{64}$/.test(key)) throw new Error(say('payproto_invalid_identifier', "Enter a valid wallet identifier or BSV address."))
  try { if (PublicKey.fromString(key).toString() !== key) throw new Error() } catch { throw new Error(say('payproto_identifier_invalid', "This identifier is invalid.")) }
  return key
}

export function validateHost(value: string): string {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error(say('payproto_host_https', "This payment link's server must use HTTPS."))
  if (url.username || url.password || url.hash || url.search) throw new Error(say('payproto_host_parts', "This payment link's server address can't contain a password, a query or a fragment."))
  return url.toString().replace(/\/+$/, '')
}

const NETWORK_LABELS = new Map([['main', 'Mainnet'], ['test', 'Testnet'], ['ttn', 'TeraTestnet'], ['tstn', 'TeraScaling Testnet']])
/** A network this wallet can be on. Codes from other wallets may name any network. */
export const isKnownNetwork = (chain: string) => NETWORK_LABELS.has(chain)
/** The network's name on the Payments page: its chip and every confirmation use this. Any other network keeps its own id. */
export const networkLabel = (chain: string) => NETWORK_LABELS.get(chain) ?? chain

/** A face-to-face code another wallet shows (a WebRTPay offer or BSV Wallet's bsvpay1: request); parsePaymentTarget reads it as its payee. */
export const isFaceToFaceCode = (text: string) => { const code = text.trim(); return code.startsWith(CODE_PREFIX) || code.startsWith('bsvpay1:') }

/** `note`: what the payee says it is for (a link's `note`, or a bitcoin: link's BIP21 `message`/`label`), shown to the payer only. */
export type PaymentTarget = { kind: 'identity'; recipient: string; amount?: number; host?: string; note?: string } | { kind: 'address'; recipient: string; amount?: number; note?: string }

/** The longest note a payment link carries (characters). */
export const NOTE_MAX = 120
/**
 * A link's note as the payer is shown it: one line, no control or bidi-override characters
 * (they could make it read differently from what it holds), trimmed and capped. '' when empty.
 */
export function cleanNote(value: string | null | undefined): string {
  if (!value) return ''
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim()
  return [...text].slice(0, NOTE_MAX).join('').trim()
}

function satsFromBsv(text: string): number {
  if (!/^\d+(?:\.\d{1,8})?$/.test(text)) throw new Error(say('payproto_amount_decimals', "The payment amount must have at most 8 decimal places."))
  const [whole, fraction = ''] = text.split('.')
  const sats = Number(whole) * 100_000_000 + Number(fraction.padEnd(8, '0'))
  if (!validAmount(sats)) throw new Error(say('payproto_amount_positive', "The payment amount must be a positive number of sats."))
  return sats
}

const networkMismatch = (theirs: string, chain: string) => isKnownNetwork(theirs)
  ? say('payproto_wrong_network', 'This request is for {{theirs}}, but your wallet is on {{yours}}. Switch networks in Settings first.', { theirs: networkLabel(theirs), yours: networkLabel(chain) })
  : say('payproto_unknown_network', 'This request is for a network this wallet does not support ({{network}}).', { network: theirs })

/**
 * A WebRTPay offer code (`webrtpay1:`), as another wallet shows it to be paid face to face:
 * it names the payee's identity key, network and optional amount, which is all this wallet
 * needs. The payee is paid live by identity key (see payFlow.ts) rather than over the code's
 * own connection, so the offer's expiry does not matter. An answer code names no payee.
 */
function offerCodeTarget(text: string, chain: string): PaymentTarget {
  let code: ReturnType<typeof decodeCode>
  try { code = decodeCode(text, { now: 0 }) } catch { throw new Error(say('payproto_code_unreadable', "This payment code could not be read. Scan it again.")) }
  if (code.kind !== 'offer') throw new Error(say('payproto_answer_code', "This is an answer code. Scan the code the recipient shows you."))
  if (code.chain === undefined) throw new Error(say('payproto_no_network', "This request does not say which network it is for, so it cannot be paid safely."))
  if (code.chain !== chain) throw new Error(networkMismatch(code.chain, chain))
  if (code.amount !== undefined && !validAmount(code.amount)) throw new Error(say('payproto_code_bad_amount', "This payment code has an invalid amount."))
  return { kind: 'identity', recipient: identityKey(code.identityKey), ...(code.amount === undefined ? {} : { amount: code.amount }) }
}

/**
 * BSV Wallet's face-to-face request (`bsvpay1:`, base64url JSON): `i` the payee's identity key,
 * `a` the optional amount, `n` the optional network, `t` a token request. Like an offer code it
 * is paid live by identity key; its pairing keys are not used.
 */
function nearbyRequestTarget(text: string, chain: string): PaymentTarget {
  let value: any
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(Utils.toArray(text.slice(8).replace(/-/g, '+').replace(/_/g, '/'), 'base64')))) } catch { throw new Error(say('payproto_code_unreadable', "This payment code could not be read. Scan it again.")) }
  if (!value || typeof value !== 'object' || value.v !== 1) throw new Error(say('payproto_code_version', "This payment code uses a version this wallet does not support."))
  if (value.t !== undefined) throw new Error(say('payproto_token_request', "This is a token request. You can only send BSV from Payments."))
  if (value.n !== undefined && value.n !== chain) throw new Error(networkMismatch(String(value.n), chain))
  if (value.a !== undefined && !validAmount(value.a)) throw new Error(say('payproto_code_bad_amount', "This payment code has an invalid amount."))
  return { kind: 'identity', recipient: identityKey(String(value.i ?? '')), ...(value.a === undefined ? {} : { amount: value.a }) }
}

export function parsePaymentTarget(input: string, chain: string): PaymentTarget {
  const text = input.trim()
  if (!text) throw new Error(say('payproto_enter_recipient', "Enter a recipient to continue."))
  if (text.startsWith(CODE_PREFIX)) return offerCodeTarget(text, chain)
  if (text.startsWith('bsvpay1:')) return nearbyRequestTarget(text, chain)
  if (/^peerpay:/i.test(text)) {
    const [key, query = '', extra] = text.slice(8).split('?')
    const params = new URLSearchParams(query)
    if (params.has('asset') || params.has('amount')) throw new Error(say('payproto_token_request', "This is a token request. You can only send BSV from Payments."))
    const amountText = params.get('sats')
    if (extra !== undefined || ['sats', 'url', 'network'].some(field => params.getAll(field).length > 1)) throw new Error(say('payproto_link_duplicate', "This payment link contains duplicate fields."))
    if (params.has('network') && params.get('network') !== chain) throw new Error(networkMismatch(params.get('network')!, chain))
    const amount = amountText === null ? undefined : /^\d+$/.test(amountText) ? Number(amountText) : NaN
    if (amount !== undefined && !validAmount(amount)) throw new Error(say('payproto_link_bad_amount', "This payment link has an invalid amount."))
    // A note is optional and only shown; older links have none.
    const note = cleanNote(params.get('note'))
    return { kind: 'identity', recipient: identityKey(key), ...(amount === undefined ? {} : { amount }), ...(params.has('url') ? { host: validateHost(params.get('url')!) } : {}), ...(note ? { note } : {}) }
  }
  if (/^(02|03)[0-9a-f]{64}$/i.test(text)) return { kind: 'identity', recipient: identityKey(text) }
  let address = text
  let amount: number | undefined
  let note = ''
  if (/^(bitcoin|bsv):/i.test(text)) {
    const [path, query = ''] = text.slice(text.indexOf(':') + 1).replace(/^\/\//, '').split('?')
    address = path
    const params = new URLSearchParams(query)
    if ([...params.keys()].some(key => key.startsWith('req-'))) throw new Error(say('payproto_link_unsupported', "This payment link requires an unsupported feature."))
    if (params.getAll('amount').length > 1) throw new Error(say('payproto_link_duplicate_amounts', "This payment link contains duplicate amounts."))
    if (params.has('amount')) amount = satsFromBsv(params.get('amount')!)
    note = cleanNote(params.get('message') ?? params.get('label'))
  }
  try {
    const decoded = Utils.fromBase58Check(address)
    if (!Array.isArray(decoded.data) || decoded.data.length !== 20 || !Array.isArray(decoded.prefix) || decoded.prefix.length !== 1 || ![0, 111].includes(decoded.prefix[0])) throw new Error()
    const expected = chain === 'main' ? 0 : 111
    if (decoded.prefix[0] !== expected) throw new Error('network')
  } catch (error) {
    if ((error as Error).message === 'network') throw new Error(chain === 'main' ? say('payproto_address_testnet', 'This address is for a test network. Switch networks in Settings first.') : say('payproto_address_mainnet', 'This address is for mainnet. Switch networks in Settings first.'))
    throw new Error(say('payproto_invalid_target', "Enter a valid wallet identifier, peerpay link, or BSV address."))
  }
  return { kind: 'address', recipient: address, ...(amount === undefined ? {} : { amount }), ...(note ? { note } : {}) }
}

/**
 * The payment link a Receive QR shows, as BSV Wallet makes it: the identity key, the optional
 * amount, and the message box host when there is one. Without a host the sender pays live, or
 * through a verified receiving service. An optional `note` (what it is for) goes last, so
 * links without one are exactly as before; readers that don't know it ignore it.
 */
export function peerPayLink(key: string, host?: string, amount?: number, note?: string, chain?: string): string {
  const params = new URLSearchParams()
  if (amount !== undefined) { if (!validAmount(amount)) throw new Error(say('payproto_enter_positive', "Enter a positive amount.")); params.set('sats', String(amount)) }
  if (host) params.set('url', validateHost(host))
  if (chain) params.set('network', chain)
  const cleaned = cleanNote(note)
  if (cleaned) params.set('note', cleaned)
  const query = params.toString()
  return `peerpay:${identityKey(key)}${query ? `?${query}` : ''}`
}
