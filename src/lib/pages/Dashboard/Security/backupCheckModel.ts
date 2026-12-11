/**
 * "Check your backup", the yearly drill on the backup page: prove the backup you kept still
 * restores this wallet, without the app showing the phrase. Either pick the right words (the
 * Greeter's PhraseCheck) or type two backup shares, which must rebuild this wallet's phrase.
 *
 * Pure, so it is tested directly (test/backupCheck.test.ts).
 */
import { normalizeRecoveryPhrase, recoverSecretFromShares } from '../../../utils/mnemonicRecovery'

export type BackupCheckMethod = 'phrase' | 'shares'
export const BACKUP_CHECK_METHODS: readonly BackupCheckMethod[] = ['phrase', 'shares']

/** The method a link asks for (`?check=phrase` or `?check=shares`), or null. */
export function requestedCheck(search: string): BackupCheckMethod | null {
  const asked = new URLSearchParams(search).get('check')
  return BACKUP_CHECK_METHODS.includes(asked as BackupCheckMethod) ? asked as BackupCheckMethod : null
}

/**
 * What the typed shares say: too few yet ("hint"), they rebuild this wallet's phrase ("ok"),
 * they are a valid set for another backup ("other"), or something is wrong with them ("error",
 * with the reason). Never returns the recovered secret.
 */
export type ShareCheckResult =
  | { tone: 'hint' }
  | { tone: 'ok' }
  | { tone: 'other' }
  | { tone: 'error'; message: string }

export function checkShares(typed: readonly string[], phrase: string): ShareCheckResult {
  const filled = typed.filter(share => share.trim())
  if (filled.length < 2) return { tone: 'hint' }
  try {
    const recovered = recoverSecretFromShares(filled)
    return recovered.kind === 'entropy' && !!phrase.trim() && normalizeRecoveryPhrase(recovered.mnemonic) === normalizeRecoveryPhrase(phrase)
      ? { tone: 'ok' } : { tone: 'other' }
  } catch (problem) {
    return { tone: 'error', message: (problem as Error)?.message || '' }
  }
}
