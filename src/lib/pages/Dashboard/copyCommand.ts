/**
 * Copying from the ⌘K palette. The palette closes as the command runs, so there is no button
 * left to turn into a check: a short toast says it was copied (or that it couldn't be).
 */
import type { TFunction } from 'i18next'
import { toastCopied } from '../../utils/toast'

export async function copyFromCommand(text: string, t: TFunction): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toastCopied(true, t)
  } catch {
    toastCopied(false, t)
  }
}
