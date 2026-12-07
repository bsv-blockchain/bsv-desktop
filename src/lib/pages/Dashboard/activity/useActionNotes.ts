/**
 * The open wallet's private transaction notes (actionNotes.ts), shared by the Activity rows, its
 * search and the details sheet: a note saved in the sheet shows on its row at once.
 */
import { useCallback, useContext, useEffect, useState } from 'react'
import { WalletContext } from '../../../WalletContext'
import { useContacts } from '../Contacts/useContacts'
import { actionNotesKey, noteFor, parseNotes, writeNote } from './actionNotes'

const listeners = new Set<() => void>()
// Parsed notes by storage key, re-read whenever the stored text changes (a logout clears it).
const cache = new Map<string, { raw: string | null; notes: Record<string, string> }>()

function notesAt(key: string): Record<string, string> {
  let raw: string | null = null
  try { raw = localStorage.getItem(key) } catch { /* storage blocked: no notes */ }
  const hit = cache.get(key)
  if (hit && hit.raw === raw) return hit.notes
  const notes = parseNotes(raw)
  cache.set(key, { raw, notes })
  return notes
}

export function useActionNotes() {
  const { chain } = useContext(WalletContext)
  const { identity } = useContacts()
  const key = identity ? actionNotesKey(identity, chain) : ''
  const [, setTick] = useState(0)
  useEffect(() => { const listener = () => setTick(n => n + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])

  const all = key ? notesAt(key) : {}

  /** Saves (or, blank, removes) a transaction's note. Throws when this computer can't store it. */
  const setNote = useCallback((txid: string, note: string) => {
    if (!key) throw new Error('Your wallet is still opening. Try again in a moment.')
    writeNote(localStorage, key, txid, note)
    listeners.forEach(listener => listener())
  }, [key])

  return { ready: !!key, notes: all, noteOf: (txid: string | undefined | null) => noteFor(all, txid), setNote }
}
