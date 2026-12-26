/**
 * When to ask for a star on GitHub: once someone has really used the app, and hardly ever again.
 * Used on 3 different days with 3 payments sent, or on 7 days without; then on Home (see
 * components/shell/StarPrompt.tsx). Any answer (star, Dismiss, the close button) is final. Shown but not
 * answered: once more after 30 days, then never. Kept on this device, for every wallet on it.
 */
export const STAR_PROMPT_KEY = 'bsv-desktop-star-prompt-v1'
/** Settings asks for the GitHub window directly. */
export const OPEN_STAR_EVENT = 'open-github-star'
const DAY = 86_400_000

export interface StarPromptState { days: number; lastDay: string; payments: number; shown: number; lastShown: number; answered: boolean }
type Store = Pick<Storage, 'getItem' | 'setItem'>
const EMPTY: StarPromptState = { days: 0, lastDay: '', payments: 0, shown: 0, lastShown: 0, answered: false }

function defaultStore(): Store | null { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

/** null when storage can't be read: then nothing is asked, as the answer couldn't be kept. */
export function readStarPrompt(store: Store | null = defaultStore()): StarPromptState | null {
  if (!store) return null
  try {
    const saved = JSON.parse(store.getItem(STAR_PROMPT_KEY) || '{}')
    const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
    return { days: count(saved.days), lastDay: typeof saved.lastDay === 'string' ? saved.lastDay : '', payments: count(saved.payments), shown: count(saved.shown), lastShown: count(saved.lastShown), answered: saved.answered === true }
  } catch { return { ...EMPTY, answered: true } }
}

/** Returns whether it was stored. */
function change(fn: (state: StarPromptState) => StarPromptState, store: Store | null): boolean {
  const state = readStarPrompt(store)
  if (!state || !store) return false
  try { store.setItem(STAR_PROMPT_KEY, JSON.stringify(fn(state))); return true } catch { return false }
}

export function noteDayUsed(now = new Date(), store = defaultStore()): void {
  const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
  change(s => (s.lastDay === today ? s : { ...s, days: s.days + 1, lastDay: today }), store)
}
export const notePaymentSent = (store = defaultStore()): void => { change(s => ({ ...s, payments: s.payments + 1 }), store) }
export const noteStarPromptShown = (now = Date.now(), store = defaultStore()): boolean => change(s => ({ ...s, shown: s.shown + 1, lastShown: now }), store)
export const noteStarPromptAnswered = (store = defaultStore()): void => { change(s => ({ ...s, lastShown: Date.now(), answered: true }), store) }

export function starPromptDue(s: StarPromptState | null, now = Date.now()): boolean {
  if (!s || s.answered || s.shown >= 2) return false
  if (s.shown === 1 && now - s.lastShown < 30 * DAY) return false
  return s.days >= 7 || (s.days >= 3 && s.payments >= 3)
}
