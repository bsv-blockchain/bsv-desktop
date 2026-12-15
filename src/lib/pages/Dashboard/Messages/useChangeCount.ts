import { useRef } from 'react'
import { sameParts } from './messagesModel'

/**
 * A number that goes up only when one of `parts` is a different object from last render (the
 * core hands back the same list until a chat changes). An effect or memo keyed on it runs again
 * when what it reads changed, not on every change anywhere in Messages.
 */
export function useChangeCount (parts: readonly unknown[]): number {
  const seen = useRef<{ parts: readonly unknown[]; n: number }>({ parts, n: 0 })
  if (!sameParts(seen.current.parts, parts)) seen.current = { parts, n: seen.current.n + 1 }
  return seen.current.n
}
