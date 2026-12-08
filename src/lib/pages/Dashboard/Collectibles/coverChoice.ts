/**
 * The picture you chose to stand for a collection (its cover): one of your items in it, kept on
 * this computer per network and collection. Used everywhere the collection's cover shows (its
 * card, the item sheet's browse bar). If that item leaves the wallet, the collection goes back to
 * its usual cover (the first item, by number, that has a picture).
 */
import { useCallback, useEffect, useState } from 'react'
import type { Collection } from './collectiblesModel'

const KEY = 'collectibles.covers.v1'
const CHANGED = 'collectibles-covers-changed'

type Choices = Record<string, string>

function read(): Choices {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {} } catch { return {} }
}

/** The collections with your chosen covers in place (where the chosen item is still in them). */
export function withCovers(collections: Collection[], chain: string, choices: Choices): Collection[] {
  return collections.map(collection => {
    const outpoint = choices[`${chain}:${collection.id}`]
    const chosen = outpoint ? collection.items.find(item => item.outpoint === outpoint) : undefined
    return chosen ? { ...collection, cover: chosen } : collection
  })
}

export function isChosenCover(collection: Collection, chain: string, choices: Choices): boolean {
  const outpoint = choices[`${chain}:${collection.id}`]
  return !!outpoint && collection.items.some(item => item.outpoint === outpoint)
}

export function useCoverChoices(chain: string) {
  const [choices, setChoices] = useState<Choices>(read)
  useEffect(() => {
    const changed = () => setChoices(read())
    window.addEventListener(CHANGED, changed)
    window.addEventListener('storage', changed)
    return () => { window.removeEventListener(CHANGED, changed); window.removeEventListener('storage', changed) }
  }, [])
  /** choose an item as the collection's cover, or null to go back to the usual one */
  const setCover = useCallback((collectionId: string, outpoint: string | null) => {
    const next = { ...read() }
    if (outpoint) next[`${chain}:${collectionId}`] = outpoint; else delete next[`${chain}:${collectionId}`]
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage full or unavailable */ }
    setChoices(next)
    window.dispatchEvent(new Event(CHANGED))
  }, [chain])
  return { choices, setCover }
}
