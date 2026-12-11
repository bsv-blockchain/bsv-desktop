/**
 * Messages' store on the desktop: one IndexedDB database in the page, one object store of
 * key → bytes. Values arrive already encrypted (kv.ts `EncryptedKv`); each profile and network
 * gets its own key prefix (messagingStore.ts).
 */
import type { Kv } from './kv'

const DB_NAME = 'bsv-messages'
const STORE = 'kv'

let opening: Promise<IDBDatabase> | null = null
function db (): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE) }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => { opening = null; reject(request.error) }
    })
  }
  return opening
}

const run = <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  db().then(database => new Promise<T>((resolve, reject) => {
    const tx = database.transaction(STORE, mode)
    const request = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(request.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))

export class IdbKv implements Kv {
  constructor (private readonly prefix: string) {}
  async get (key: string) {
    const value = await run<unknown>('readonly', store => store.get(this.prefix + key))
    return value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : undefined
  }
  async set (key: string, value: Uint8Array) { await run('readwrite', store => store.put(value, this.prefix + key)) }
  async delete (key: string) { await run('readwrite', store => store.delete(this.prefix + key)) }
  async keys (prefix: string) {
    const from = this.prefix + prefix
    const range = IDBKeyRange.bound(from, from + '￿')
    const keys = await run<IDBValidKey[]>('readonly', store => store.getAllKeys(range))
    return keys.map(key => String(key).slice(this.prefix.length))
  }
}

/** Removes everything Messages kept for a prefix (a profile removed from this computer). */
export async function clearMessagesStore (prefix: string): Promise<void> {
  const kv = new IdbKv(prefix)
  for (const key of await kv.keys('')) await kv.delete(key)
}
