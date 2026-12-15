/**
 * Messages' history in a settings backup (Settings → Backup, and the .bsvsettings file saved
 * beside a wallet data file): added when saving, brought in when opening. Sealed with the rest of
 * the file by the wallet (localData/file.ts), so only this wallet profile can read it.
 *
 * History alone doesn't put a device in a chat: another member (usually another of my devices)
 * still has to add it. Until then the chats show here, with their history, as waiting.
 */
import type { LocalDataBundle } from '../localData'
import { fromBase64, toBase64 } from './history'
import { setPendingHistory } from './link'
import { getMessenger } from './messagingStore'

/** The bundle with this profile's message history added (when Messages is open for it). */
export async function withMessages (bundle: LocalDataBundle): Promise<LocalDataBundle> {
  const messenger = getMessenger()
  const snapshot = messenger?.getSnapshot()
  if (!messenger || snapshot?.status !== 'ready' || snapshot.me?.w.toLowerCase() !== bundle.identityKey.toLowerCase()) return bundle
  const parts = await messenger.exportHistory()
  if (!parts.length) return bundle
  return { ...bundle, messages: { w: snapshot.me.w, chats: snapshot.chats.length, parts: parts.map(toBase64) } }
}

/** Brings a bundle's message history in: now if Messages is open for that profile, else when it opens. */
export async function bringMessages (bundle: LocalDataBundle): Promise<void> {
  if (!bundle.messages || bundle.messages.w.toLowerCase() !== bundle.identityKey.toLowerCase()) return
  const parts = bundle.messages.parts.map(fromBase64)
  const messenger = getMessenger()
  const snapshot = messenger?.getSnapshot()
  if (messenger && snapshot?.status === 'ready' && snapshot.me?.w === bundle.messages.w) await messenger.importHistory(parts)
  else setPendingHistory(bundle.messages.w, parts)
}
