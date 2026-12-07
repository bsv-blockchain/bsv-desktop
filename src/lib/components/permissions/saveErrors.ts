/**
 * A permission answer whose saving failed. The wallet answers the app's waiting request first and
 * then records a lasting grant as a small on-chain token. That second step can fail (no funds
 * for the token, storage offline), and the promise rejects after the prompt has moved on.
 *
 * Unhandled, that rejection surfaced as an uncaught error and the person was never told. Here
 * it is logged, and the person hears that the app may ask again. Nothing is retried, and no
 * grant or deny call changes.
 */
import i18n from 'i18next'
import { toast } from '../../utils/toast'

export function catchPermissionSave<T>(promise: Promise<T> | undefined | null, what: string): Promise<T | undefined> | undefined {
  return promise?.catch(error => {
    console.error(`[permissions] ${what} could not be saved:`, error)
    toast.warning(i18n.t('perm_save_failed'))
    return undefined
  })
}
