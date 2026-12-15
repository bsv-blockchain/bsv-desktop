/**
 * When a collectible was issued: a date its metadata gives (mintedAt, issued, date…), or else
 * the time of the block that holds its transaction, asked of WhatsOnChain once and kept on this
 * computer (a block's time doesn't change). Not yet in a block, or the lookup failed: no date.
 *
 * The transaction is the one the wallet holds it in. For an inscription still where it was made
 * (as the calendar's are) that is its issue; for one that was passed on, it's when it last moved.
 */
import { useEffect, useState } from 'react'
import { wocApiBase, type Chain } from '../../../utils/woc'
import { wocFetch } from '../../../utils/RateLimitedFetch'
import type { Collectible } from './collectiblesModel'

const DATE_KEYS = ['mintedAt', 'minted', 'issuedAt', 'issued', 'createdAt', 'created', 'date', 'timestamp']
const CACHE_KEY = 'collectibles.issued.v1'

/** A date from text: an ISO date, or Unix time in seconds or milliseconds. */
export function parseIssueDate(value: string | undefined): number | undefined {
  if (!value) return undefined
  const text = value.trim()
  if (/^\d{9,13}$/.test(text)) {
    const n = Number(text)
    const ms = text.length <= 10 ? n * 1000 : n
    return ms > Date.UTC(2009, 0, 1) && ms < Date.now() + 86_400_000 ? ms : undefined
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return undefined
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? ms : undefined
}

/** The date the item's metadata gives, if any (keys matched without regard to case). */
export function metadataIssueDate(map: Record<string, string>): number | undefined {
  const lower = new Map(Object.entries(map).map(([key, value]) => [key.toLowerCase(), value]))
  for (const key of DATE_KEYS) {
    const ms = parseIssueDate(lower.get(key.toLowerCase()))
    if (ms !== undefined) return ms
  }
  return undefined
}

function readCache(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {} } catch { return {} }
}
function writeCache(key: string, ms: number) {
  try {
    const cache = readCache()
    cache[key] = ms
    // keep it small: the newest 2,000 lookups
    const entries = Object.entries(cache)
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries.slice(-2000))))
  } catch { /* storage full or unavailable: ask again next time */ }
}

const inFlight = new Map<string, Promise<number | undefined>>()

async function blockTime(chain: Chain, txid: string): Promise<number | undefined> {
  const key = `${chain}:${txid}`
  const cached = readCache()[key]
  if (cached) return cached
  let request = inFlight.get(key)
  if (!request) {
    request = (async () => {
      try {
        const response = await wocFetch.fetch(`${wocApiBase(chain)}/tx/hash/${txid}`)
        if (!response.ok) return undefined
        const body = await response.json() as { blocktime?: number; time?: number }
        const seconds = body.blocktime || body.time
        if (!seconds) return undefined // not in a block yet
        const ms = seconds * 1000
        writeCache(key, ms)
        return ms
      } catch { return undefined } finally { inFlight.delete(key) }
    })()
    inFlight.set(key, request)
  }
  return request
}

/** The item's issue date (ms), once known; undefined while looking or when there's none. */
export function useIssuedAt(item: Pick<Collectible, 'txid' | 'map'>, chain: Chain, enabled = true): number | undefined {
  const fromMetadata = metadataIssueDate(item.map)
  const [fetched, setFetched] = useState<{ txid: string; ms?: number }>()
  useEffect(() => {
    if (fromMetadata !== undefined || !enabled || !item.txid) return
    let alive = true
    void blockTime(chain, item.txid).then(ms => { if (alive) setFetched({ txid: item.txid, ms }) })
    return () => { alive = false }
  }, [chain, item.txid, fromMetadata, enabled])
  return fromMetadata ?? (fetched?.txid === item.txid ? fetched.ms : undefined)
}
