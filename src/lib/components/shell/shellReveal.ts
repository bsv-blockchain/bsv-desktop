/**
 * The app arriving after "Opening your wallet" (at launch and after every unlock): the sidebar
 * slides in, then the header, then the page, section by section, a beat apart. It plays once,
 * when the dashboard mounts; moving between pages doesn't replay it (the dashboard drops these
 * styles once it has played, see REVEAL_TOTAL_MS).
 *
 * A page marks the container whose children should arrive one by one with
 * `data-reveal-stagger` (Home does: the balance card, then each section). Any other page
 * arrives as one piece.
 *
 * Reduced motion: a plain, short fade, with nothing moving.
 */
import { keyframes } from '@emotion/react'
import { EASE_OUT } from '../art/motion'

const fromSide = keyframes`
  from { opacity: 0; transform: translateX(-14px); }
  to { opacity: 1; transform: none; }
`
const fromAbove = keyframes`
  from { opacity: 0; transform: translateY(-6px); }
  to { opacity: 1; transform: none; }
`
const fromBelow = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: none; }
`
const fadeIn = keyframes`
  from { opacity: 0; }
  to { opacity: 1; }
`

const DURATION_MS = 460
/** the gap between one piece and the next */
export const REVEAL_STEP_MS = 70
/** how many of a page's sections get their own beat; the rest arrive with the last */
const STAGGERED = 6
/** long enough for every piece to have landed (a lazily loaded page can mount a little late) */
export const REVEAL_TOTAL_MS = 1600

const arrive = (name: ReturnType<typeof keyframes>, delay: number) => ({
  animation: `${name} ${DURATION_MS}ms ${EASE_OUT} ${delay}ms backwards`,
  '@media (prefers-reduced-motion: reduce)': { animation: `${fadeIn} 200ms linear ${Math.round(delay / 3)}ms backwards` },
})

const page = 2 * REVEAL_STEP_MS
const sections = Object.fromEntries(Array.from({ length: STAGGERED }, (_, i) =>
  // The i-th rule matches every section from the (i+1)-th on; rules have equal weight, so the
  // last that matches wins: section k gets beat min(k, STAGGERED - 1). Sibling selectors rather
  // than :nth-child, which Emotion warns about on every render.
  [`& [data-reveal-stagger] > ${'* + '.repeat(i)}*`, arrive(fromBelow, page + i * REVEAL_STEP_MS)]))

/** `sx` for the dashboard's outermost box while it reveals */
export const shellRevealSx = {
  '& #app-sidebar': arrive(fromSide, 0),
  '& > * > header': arrive(fromAbove, REVEAL_STEP_MS),
  // A page with sections arrives section by section; any other page as one piece.
  '& main > :not(:has([data-reveal-stagger]))': arrive(fromBelow, page),
  '& [data-reveal-stagger] > *': arrive(fromBelow, page + STAGGERED * REVEAL_STEP_MS),
  ...sections,
}

/** the opening screen's drifting lights leaving as the app arrives */
export const fadeAway = keyframes`
  from { opacity: 1; }
  to { opacity: 0; }
`
