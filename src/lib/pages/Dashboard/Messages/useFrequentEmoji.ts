/**
 * The emoji this profile uses most on this computer (emoji.ts `frequentEmoji` / `noteEmojiUse`),
 * kept in localStorage per profile. Every screen that shows them (hover actions, the picker)
 * follows a new use at once.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { frequentEmoji, noteEmojiUse } from '../../../services/messaging/emoji'
import { useMessagesSelector } from '../../../services/messaging/messagingStore'
import { storageFrequentStore } from './messagesModel'

const listeners = new Set<() => void>()
let version = 0
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getVersion = () => version

export function useFrequentEmoji (): { frequent: string[]; note: (emoji: string) => void } {
  const me = useMessagesSelector(s => s.me?.w ?? '')
  const tick = useSyncExternalStore(subscribe, getVersion, getVersion)
  const store = useMemo(() => storageFrequentStore(typeof localStorage === 'undefined' ? undefined : localStorage, `messages-emoji-frequent-v1:${me || 'default'}`), [me])
  const frequent = useMemo(() => frequentEmoji(store), [store, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const note = useCallback((emoji: string) => {
    noteEmojiUse(store, emoji)
    version++
    listeners.forEach(l => l())
  }, [store])
  return { frequent, note }
}
