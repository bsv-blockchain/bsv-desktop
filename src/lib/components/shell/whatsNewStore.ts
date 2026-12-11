/**
 * "What's new" after an update (after BSV Browser's WhatsNew): the release notes of the version
 * now running, once per version, and never on a fresh install.
 *
 * - `appLastVersion` records the version that last ran. With no record and nothing else from an
 *   earlier launch on this device, it's a fresh install: the first-run welcome covers that.
 * - `whatsNewSeen_<version>` marks the notes of a version as shown.
 * - The notes come from the update the updater offered (kept by {@link rememberReleaseNotes}
 *   when it arrived), or else from the version's GitHub release, the updater's own source.
 */
import { normalizeReleaseNotes } from '../../utils/formatReleaseNotes'

export const LAST_VERSION_KEY = 'appLastVersion'
export const whatsNewSeenKey = (version: string) => `whatsNewSeen_${version}`
export const releaseNotesKey = (version: string) => `whatsNewNotes_${version}`
/** A version whose notes couldn't be fetched (offline, GitHub down): still owed, tried again later. */
export const WHATS_NEW_PENDING_KEY = 'whatsNewPending'
/** Set by earlier versions, before the last version was recorded: proof this isn't a fresh install. */
const EARLIER_LAUNCH_PREFIXES = ['firstRunSeen_', 'tourSeen_']

const RELEASES_API = 'https://api.github.com/repos/bsv-blockchain/bsv-desktop/releases/tags/'

type Store = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'key' | 'removeItem'>> & { length?: number }

function hasEarlierLaunch(storage: Store): boolean {
  if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return false
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && EARLIER_LAUNCH_PREFIXES.some(prefix => key.startsWith(prefix))) return true
  }
  return false
}

/**
 * Records this launch's version and says whether its notes are due. Call once per launch,
 * before the first-run welcome can mark anything.
 */
export function takeWhatsNewDue(version: string | undefined, storage: Store = localStorage): boolean {
  if (!version) return false
  try {
    const previous = storage.getItem(LAST_VERSION_KEY)
    storage.setItem(LAST_VERSION_KEY, version)
    if (storage.getItem(whatsNewSeenKey(version)) !== null) return false
    // Owed from an earlier launch that couldn't reach the notes.
    if (storage.getItem(WHATS_NEW_PENDING_KEY) === version) return true
    if (previous === version) return false
    return previous !== null || hasEarlierLaunch(storage)
  } catch {
    // Without storage it can't be shown just once.
    return false
  }
}

export function markWhatsNewSeen(version: string, storage: Store = localStorage): void {
  try {
    storage.setItem(whatsNewSeenKey(version), new Date().toISOString())
    storage.removeItem?.(releaseNotesKey(version))
    if (storage.getItem(WHATS_NEW_PENDING_KEY) === version) storage.removeItem?.(WHATS_NEW_PENDING_KEY)
  } catch { /* private mode / blocked storage */ }
}

/** The notes couldn't be reached: show them when they can be (next launch, or back online). */
export function markWhatsNewPending(version: string, storage: Store = localStorage): void {
  try { storage.setItem(WHATS_NEW_PENDING_KEY, version) } catch { /* blocked storage: it's skipped, as before */ }
}

/** Keeps the notes of an update the updater offered, for when that version first runs. */
export function rememberReleaseNotes(info: { version?: string; releaseNotes?: unknown } | null | undefined, storage: Store = localStorage): void {
  if (!info?.version) return
  const notes = normalizeReleaseNotes(info.releaseNotes).trim()
  if (!notes) return
  try { storage.setItem(releaseNotesKey(info.version), notes) } catch { /* too large or blocked: GitHub is the fallback */ }
}

/** The notes of `version`: kept from the update, else its GitHub release. Empty when neither has any. */
export async function loadReleaseNotes(version: string, { storage = localStorage, fetcher = fetch, timeoutMs = 8000, onUnreachable }: { storage?: Store; fetcher?: typeof fetch; timeoutMs?: number; /** GitHub couldn't be reached (as opposed to: the release has no notes) */ onUnreachable?: () => void } = {}): Promise<string> {
  try {
    const kept = storage.getItem(releaseNotesKey(version))
    if (kept?.trim()) return kept
  } catch { /* fall through to GitHub */ }
  const tags = version.startsWith('v') ? [version] : [`v${version}`, version]
  for (const tag of tags) {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    try {
      const response = await fetcher(`${RELEASES_API}${encodeURIComponent(tag)}`, { headers: { Accept: 'application/vnd.github+json' }, signal: abort.signal })
      if (response.ok) {
        const release = await response.json() as { body?: unknown }
        return typeof release?.body === 'string' ? release.body.trim() : ''
      }
    } catch {
      onUnreachable?.()
      return ''
    } finally {
      clearTimeout(timer)
    }
  }
  return ''
}
