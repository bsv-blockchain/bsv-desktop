/**
 * "Done. Undo" for removals that can be taken back, as BSV Browser does after unpinning or
 * resetting a site's permissions: the change shows as done at once, and is only committed
 * when the toast closes without Undo. Undo restores the previous state and commits nothing.
 *
 *   undoToast(message, { commit: () => save(next), undo: () => setList(prev) })
 *
 * The toast stays for 6 seconds (Sonner pauses it while hovered) and its Undo is a real button
 * in the toast, reachable by keyboard (Sonner's region: Alt+T).
 */
import { toast } from './toast'
import i18n from 'i18next'

/** Commits still waiting on an open toast. Flushed if the window goes away first, so quitting
 * the app inside the Undo window never silently drops a change the person already made. */
const pending = new Set<() => void>()
if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => { pending.forEach(run => run()); pending.clear() })

/**
 * Only for changes that are safe to delay by a few seconds. Never for security decisions
 * such as revoking an app's access: those take effect at once, behind a confirmation.
 */
export function undoToast(message: string, { commit, undo, ms = 6000 }: { commit: () => void | Promise<void>; undo: () => void; ms?: number }): void {
  let undone = false
  let done = false
  const run = () => { if (done || undone) return; done = true; pending.delete(run); void Promise.resolve(commit()).catch(error => console.error('[undoToast] commit failed:', error)) }
  pending.add(run)
  toast.info(message, {
    autoClose: ms,
    action: { label: i18n.t('undo'), onClick: () => { undone = true; pending.delete(run); undo() } },
    onClose: run,
  })
}
