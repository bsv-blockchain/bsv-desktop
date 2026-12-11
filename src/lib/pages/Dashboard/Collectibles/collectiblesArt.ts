/**
 * Collectible pictures as image URLs, each fetched once.
 *
 * An inscribed image is already in the wallet (the locking script). A b:// link names a B://
 * upload: its raw transaction comes from WhatsOnChain (rate limited, with retries), output 0 holds
 * the file. Many advent cards share one drawing, so a drawing is fetched once and kept:
 *   - in memory for this session (one promise per txid, so cards on screen together share it);
 *   - in IndexedDB across launches (it also works where Cache Storage doesn't, e.g. file://).
 * Image URLs are blob: URLs; there are only as many as there are distinct drawings.
 */
import { useEffect, useState } from 'react'
import { wocFetch } from '../../../utils/RateLimitedFetch'
import { wocApiBase, type Chain } from '../../../utils/woc'
import { bFileFromTransaction } from './ordinals'
import type { Collectible } from './collectiblesModel'

/** Files bigger than this aren't shown (a collectible picture is far smaller). */
const MAX_BYTES = 25 * 1024 * 1024
const DB_NAME = 'collectibles-art'
const STORE = 'files'

const memory = new Map<string, Promise<string>>()

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE) }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    } catch { resolve(null) }
  })
}
let db: Promise<IDBDatabase | null> | null = null
const database = () => (db ??= openDb())

async function readCached(key: string): Promise<Blob | null> {
  const store = await database()
  if (!store) return null
  return new Promise(resolve => {
    try {
      const request = store.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null)
      request.onerror = () => resolve(null)
    } catch { resolve(null) }
  })
}

async function writeCached(key: string, blob: Blob): Promise<void> {
  const store = await database()
  if (!store) return
  try { store.transaction(STORE, 'readwrite').objectStore(STORE).put(blob, key) } catch { /* kept in memory only */ }
}

async function fetchBFile(chain: Chain, txid: string): Promise<Blob> {
  const key = `${chain}:${txid}`
  const cached = await readCached(key)
  if (cached) return cached
  const response = await wocFetch.fetch(`${wocApiBase(chain)}/tx/${txid}/hex`)
  if (!response.ok) throw new Error(`Couldn't load the picture (${response.status}).`)
  const rawHex = (await response.text()).trim()
  if (!/^[0-9a-f]+$/i.test(rawHex) || rawHex.length > MAX_BYTES * 2) throw new Error("This picture isn't available.")
  const file = bFileFromTransaction(rawHex)
  if (!file) throw new Error("This picture isn't available.")
  const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mediaType })
  void writeCached(key, blob)
  return blob
}

/** The image URL for a collectible's picture, or null when it has none to show as an image. */
export function pictureUrl(item: Pick<Collectible, 'outpoint' | 'picture'>, chain: Chain): Promise<string> | null {
  const picture = item.picture
  if (picture.kind === 'inline') {
    if (picture.bytes.length > MAX_BYTES) return null
    const key = `inline:${item.outpoint}`
    let url = memory.get(key)
    if (!url) { url = Promise.resolve(URL.createObjectURL(new Blob([new Uint8Array(picture.bytes)], { type: picture.contentType }))); memory.set(key, url) }
    return url
  }
  if (picture.kind === 'b') {
    const key = `b:${chain}:${picture.txid}`
    let url = memory.get(key)
    if (!url) {
      url = fetchBFile(chain, picture.txid).then(blob => {
        if (!blob.type.startsWith('image/')) throw new Error("This file isn't a picture.")
        return URL.createObjectURL(blob)
      })
      // A failure can be retried on the next visit.
      url.catch(() => { memory.delete(key) })
      memory.set(key, url)
    }
    return url
  }
  return null
}

export type PictureState = { status: 'idle' | 'loading' | 'none' | 'error'; url?: undefined } | { status: 'ready'; url: string }

/** Loads the picture once `active` (on screen); 'none' when there is nothing to show as an image. */
export function usePicture(item: Pick<Collectible, 'outpoint' | 'picture'> | null | undefined, chain: Chain, active: boolean): PictureState {
  const [state, setState] = useState<PictureState>({ status: 'idle' })
  const key = item ? `${item.outpoint}:${item.picture.kind === 'b' ? item.picture.txid : ''}` : ''
  useEffect(() => {
    if (!item) { setState({ status: 'none' }); return }
    if (!active) return
    let alive = true
    const promise = pictureUrl(item, chain)
    if (!promise) { setState({ status: 'none' }); return }
    setState({ status: 'loading' })
    promise.then(url => { if (alive) setState({ status: 'ready', url }) }, () => { if (alive) setState({ status: 'error' }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, chain, active])
  return state
}
