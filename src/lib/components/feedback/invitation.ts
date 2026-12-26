import { createInvitation } from './feedback'
import { readStarPrompt, type StarPromptState } from '../../utils/starPrompt'

export const OPEN_FEEDBACK = 'open-wallet-feedback'
export const invitation = createInvitation({
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value)
})

// Stars go first. Check the time of the *task*, so aging into eligibility
// can't make an old payment produce a surprise invitation at startup.
export function afterStar(state: StarPromptState | null, taskAt: number) {
  return (
    !!state &&
    (state.answered || state.shown >= 2) &&
    state.lastShown > 0 &&
    taskAt - state.lastShown >= 30 * 86_400_000
  )
}

export function canInvite(taskAt: number) {
  return !window.electronAPI?.githubStar || afterStar(readStarPrompt(), taskAt)
}
