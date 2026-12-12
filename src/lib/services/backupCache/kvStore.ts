/**
 * The small key-value store the backup code keeps its bookkeeping in (push cursors, the
 * device id, the opt-out). In the app this is the renderer's localStorage. Tests hand in a
 * `Map`-backed one, because the tests run in plain Node.
 */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  /** Every key in the store (to find a pseudonym's cursors). */
  keys(): string[]
}

export function localStorageStore(): KeyValueStore {
  return {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: key => localStorage.removeItem(key),
    keys: () => {
      const out: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k != null) out.push(k)
      }
      return out
    }
  }
}

export function memoryStore(initial: Record<string, string> = {}): KeyValueStore & { map: Map<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: key => { map.delete(key) },
    keys: () => [...map.keys()]
  }
}

let current: KeyValueStore | undefined

/** The store in use: localStorage unless a test (or the app) set another. */
export function getKeyValueStore(): KeyValueStore {
  return current ?? (current = localStorageStore())
}

/** Test seam: pass nothing to go back to localStorage. */
export function setKeyValueStore(store?: KeyValueStore): void {
  current = store
}
