import { Hash, Utils } from '@bsv/sdk'

export interface TwetchAttribute {
  name: string
  value: string
  rarity?: string
  count?: number
}

export interface TwetchDetails {
  rarity?: string
  rank?: number
  series?: number
  score?: string
  attributes: TwetchAttribute[]
}

export interface TwetchToken {
  contract: string
  number: number
  title: string
  image: string
  pubKeyHash: string
  details: TwetchDetails
}

export const validContract = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export function marketToken(link: string) {
  try {
    const url = new URL(link.trim())
    const contract = /^\/market\/([a-f0-9]{64})\/?$/.exec(url.pathname)?.[1]
    const number = url.searchParams.get('token')
    if (url.origin === 'https://twetch.com' && contract && number && /^\d{1,9}$/.test(number)) return { contract, number: Number(number) }
  } catch { /* incomplete link */ }
  return null
}

// HASH160 <contract hash> EQUALVERIFY, P2PKH, RETURN, exactly one JSON push.
// Parse the push length explicitly: the SDK treats everything after RETURN as opaque.
export function parseTwetch(script: string, contract: string): TwetchToken | null {
  if (!validContract(contract) || script.length > 132000 || script.length % 2) return null
  const match = /^a914([a-f0-9]{40})8876a914([a-f0-9]{40})88ac6a([a-f0-9]+)$/i.exec(script)
  if (!match || Utils.toHex(Hash.hash160(Utils.toArray(contract, 'hex'))) !== match[1].toLowerCase()) return null
  const bytes = Utils.toArray(match[3], 'hex')
  const op = bytes[0]
  const start = op < 76 ? 1 : op === 76 ? 2 : op === 77 ? 3 : 0
  const length = start === 1 ? op : start === 2 ? bytes[1] : bytes[1] + 256 * bytes[2]
  if (!start || bytes.length !== start + length) return null
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes.slice(start))))
    if (!Number.isSafeInteger(data.number) || data.number < 0 || typeof data.title !== 'string' || !data.title.trim() ||
        typeof data.image !== 'string' || !/^b:\/\/[a-f0-9]{64}$/i.test(data.image)) return null
    const series = positiveInt(data.series)
    const attributes: TwetchAttribute[] = []
    if (Array.isArray(data.attributes)) for (const a of data.attributes) {
      if (typeof a?.trait_type !== 'string' || !a.trait_type.trim() || !['number', 'string', 'boolean'].includes(typeof a.value)) continue
      const count = positiveInt(a.count)
      attributes.push({
        name: a.trait_type.trim(), value: String(a.value), rarity: label(a.rarity),
        count: count && (!series || count <= series) ? count : undefined,
      })
    }
    const details: TwetchDetails = {
      attributes, series, rarity: label(data.rarity), rank: positiveInt(data.rank),
      score: typeof data.score === 'number' && Number.isFinite(data.score) ? String(data.score) : label(data.score),
    }
    return { contract, number: data.number, title: data.title.trim(), image: data.image, details, pubKeyHash: match[2].toLowerCase() }
  } catch { return null }
}

export function relockTwetch(script: string, contract: string, hash: number[]): string {
  if (hash.length !== 20 || !parseTwetch(script, contract)) throw new Error('Invalid Twetch lock.')
  return script.slice(0, 52) + Utils.toHex(hash) + script.slice(92)
}

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined
}

function label(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

// The publisher's rarity tier and a trait's actual frequency can disagree.
// Keep the tier verbatim and order by observed count, with unknown counts last.
export function rarestFirst(details: TwetchDetails): TwetchAttribute[] {
  return [...details.attributes].sort((a, b) => (a.count ?? Infinity) - (b.count ?? Infinity))
}

export function frequency(count?: number, series?: number, locale?: string): string {
  if (!count || !series || count > series) return ''
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
  return count / series < 0.0001 ? '<' + percent.format(0.0001) : percent.format(count / series)
}

export function stats(details: TwetchDetails, locale?: string): Array<[string, string]> {
  const rows: Array<[string, string]> = []
  if (details.rarity) rows.push(['collect_rarity', details.rarity])
  if (details.rank) rows.push(['collect_rank', '#' + details.rank.toLocaleString(locale)])
  if (details.series) rows.push(['collect_series', details.series.toLocaleString(locale)])
  if (details.score) rows.push(['collect_score', details.score])
  return rows
}
