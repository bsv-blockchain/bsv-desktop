/**
 * "Moving from another computer? Bring your settings and notes": offered once per wallet, on a
 * computer that has none of the person's own data for it (no address contacts, notes, people paid
 * or blocked apps) while the wallet itself has history (it was used somewhere else) or a settings
 * file came in with a wallet data file. "Not now" hides it for good for that wallet here.
 */
import { browserLocalData, hasLocalDataFor } from './bundle'
import type { LocalDataStorage } from './registry'

export const MOVE_PROMPT_DISMISSED_PREFIX = 'localdata-move-prompt-v1:'
export const movePromptKey = (identityKey: string) => `${MOVE_PROMPT_DISMISSED_PREFIX}${identityKey.toLowerCase()}`

export function isMovePromptDismissed (identityKey: string, storage: LocalDataStorage | null = browserLocalData()): boolean {
  try { return !!identityKey && storage?.getItem(movePromptKey(identityKey)) === '1' } catch { return false }
}

export function dismissMovePrompt (identityKey: string, storage: LocalDataStorage | null = browserLocalData()): void {
  try { if (identityKey) storage?.setItem(movePromptKey(identityKey), '1') } catch { /* shows again next time */ }
}

export function shouldOfferMove ({ identityKey, chain, walletHasHistory, settingsWaiting = false, storage = browserLocalData() }: {
  identityKey: string
  chain: string
  /** the wallet has transactions (so it was used before, likely on another computer) */
  walletHasHistory: boolean
  /** a settings file arrived with a wallet data file opened here */
  settingsWaiting?: boolean
  storage?: LocalDataStorage | null
}): boolean {
  if (!identityKey || isMovePromptDismissed(identityKey, storage)) return false
  if (!walletHasHistory && !settingsWaiting) return false
  return !hasLocalDataFor(identityKey, chain, storage)
}
