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
import { sessionGrants } from './sessionGrants'
import { rememberOnDevice } from './deviceGrants'

/** A lasting approval ("For 30 days", "Always") was saved with the wallet, so every device has it. */
export const SAVED_EVERYWHERE_EVENT = 'permission-saved-everywhere'

/**
 * `requestID`: a grant's request. A lasting choice ("For 30 days", "Always") whose token couldn't
 * be saved (most often: no money in the wallet for it) is remembered on this computer instead
 * (deviceGrants.ts), so the app doesn't ask again; the person is told it's kept here only.
 */
export function catchPermissionSave<T>(promise: Promise<T> | undefined | null, what: string, requestID?: string): Promise<T | undefined> | undefined {
  return promise?.then(value => {
    // Saved with the wallet: nothing to keep here. A lasting choice says so (SavedEverywhereNotice).
    if (sessionGrants.takeLasting(requestID) && typeof window !== 'undefined') window.dispatchEvent(new Event(SAVED_EVERYWHERE_EVENT))
    return value
  }, error => {
    console.error(`[permissions] ${what} could not be saved:`, error)
    const held = sessionGrants.takeLasting(requestID)
    if (held && rememberOnDevice(held.key, held.expiry)) toast.info(i18n.t('perm_saved_on_device'))
    else toast.warning(i18n.t('perm_save_failed'))
    return undefined
  })
}
