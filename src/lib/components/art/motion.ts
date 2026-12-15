/**
 * Motion for the empty-state illustrations: CSS keyframes, ported from BSV Browser's
 * components/art/motion.ts (same beats, same easing, same keyframes) so the pictures move
 * the same way in both apps. Slow and calm, so the art never pulls the eye away from the
 * words and the button under it.
 *
 * Every loop shares one of two beats (LOOP_MS / SLOW_MS) so the pieces of a picture keep
 * time with each other.
 *
 * Reduced motion: `loop()` turns the animation off outright and the piece shows its base
 * style, which every illustration draws as a resting frame that reads well on its own. (The
 * app's global reduced-motion rule only shortens durations; on an infinite loop that would
 * flicker, so the art opts out explicitly.)
 */
import { keyframes } from '@emotion/react'

export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'
export const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'

/** one beat for the pictures that tell a small story */
export const LOOP_MS = 4800
/** a slower beat for ambient drift */
export const SLOW_MS = 6400

type Keyframes = ReturnType<typeof keyframes>

/**
 * A looping animation for an `sx` prop. Fill mode `backwards` holds the first frame through
 * the delay, so staggered pieces don't flash in early.
 */
export function loop(name: Keyframes, { duration = LOOP_MS, delay = 0, easing = EASE_IN_OUT }: { duration?: number; delay?: number; easing?: string } = {}) {
  return {
    animation: `${name} ${duration}ms ${easing} ${delay}ms infinite backwards`,
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  }
}

/** a card breathing: drifts up a few points and back */
export const floatY = keyframes`
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-5px); }
`

/** a card arriving on top of the stack, staying, then leaving to make room */
export const cardArrive = keyframes`
  0% { opacity: 0; transform: translateY(-26px) scale(0.94); }
  14% { opacity: 1; transform: translateY(0) scale(1); }
  78% { opacity: 1; transform: translateY(0) scale(1); }
  92%, 100% { opacity: 0; transform: translateY(8px) scale(0.98); }
`

/** a skeleton line being written out from the left (set transform-origin: left) */
export const lineWrite = keyframes`
  0% { transform: scaleX(0); }
  24%, 82% { transform: scaleX(1); }
  96%, 100% { transform: scaleX(0); }
`

/** a small mark popping in after the main motion lands */
export const popIn = keyframes`
  0%, 22% { opacity: 0; transform: scale(0.4); }
  32% { opacity: 1; transform: scale(1.12); }
  38%, 80% { opacity: 1; transform: scale(1); }
  92% { opacity: 0; transform: scale(0.9); }
  100% { opacity: 0; transform: scale(0.4); }
`

/** a chip sliding in from the right, staying, sliding back out */
export const chipIn = keyframes`
  0% { opacity: 0; transform: translateX(24px); }
  14%, 80% { opacity: 1; transform: translateX(0); }
  94% { opacity: 0; transform: translateX(0); }
  100% { opacity: 0; transform: translateX(24px); }
`

/** a switch's knob moving to "on" (rests on) */
export const knobOn = keyframes`
  0%, 30% { transform: translateX(-10px); }
  40%, 82% { transform: translateX(0); }
  92%, 100% { transform: translateX(-10px); }
`

/** a dot travelling along a link and back */
export const travel = (distance: number) => keyframes`
  0% { opacity: 0; transform: translateX(0); }
  10% { opacity: 1; transform: translateX(0); }
  45% { opacity: 1; transform: translateX(${distance}px); }
  55% { opacity: 0; transform: translateX(${distance}px); }
  100% { opacity: 0; transform: translateX(0); }
`

/** a ring spreading out from a point and fading (rests hidden) */
export const ripple = keyframes`
  0% { opacity: 0.5; transform: scale(0.6); }
  70%, 100% { opacity: 0; transform: scale(1.8); }
`

/** a magnifier searching back and forth across a page */
export const sweep = keyframes`
  0%, 100% { transform: translate(-34px, 6px) rotate(-8deg); }
  50% { transform: translate(34px, -6px) rotate(8deg); }
`

/** a row of a list fading in and out, as if looked for and not found */
export const fadeHint = keyframes`
  0%, 100% { opacity: 0.35; }
  50% { opacity: 0.12; }
`

/** a band of light crossing the glass now and then (rests off-card) */
export const glint = keyframes`
  0%, 70% { transform: translateX(-160px) rotate(20deg); }
  100% { transform: translateX(220px) rotate(20deg); }
`

/** a fingertip tap: a ring that lands, presses and fades (rests hidden) */
export const tap = keyframes`
  0%, 24% { opacity: 0; transform: scale(1.6); }
  32% { opacity: 0.9; transform: scale(1); }
  38% { opacity: 0.9; transform: scale(0.85); }
  48%, 100% { opacity: 0; transform: scale(1.3); }
`

/** a confirmation chip popping in after the main action lands */
export const chipConfirm = keyframes`
  0%, 62% { opacity: 0; transform: scale(0.6); }
  70% { opacity: 1; transform: scale(1.08); }
  74%, 90% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.9); }
`

/** a word being typed: the clip around it widens letter by letter (use `steps(n)` easing) */
export const typeIn = (width: number) => keyframes`
  0% { width: 0; }
  40%, 86% { width: ${width}px; }
  94%, 100% { width: 0; }
`

/** a text cursor blinking */
export const caretBlink = keyframes`
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0; }
`

/** a results badge landing after a search finishes typing */
export const resultLand = keyframes`
  0%, 44% { opacity: 0; transform: scale(0.5); }
  52% { opacity: 1; transform: scale(1.15); }
  56%, 86% { opacity: 1; transform: scale(1); }
  94% { opacity: 0; transform: scale(0.9); }
  100% { opacity: 0; transform: scale(0.5); }
`

/** label crossfade timed with knobOn: the "before" word leaves as the knob moves */
export const labelBefore = keyframes`
  0%, 32% { opacity: 1; }
  38%, 84% { opacity: 0; }
  90%, 100% { opacity: 1; }
`

/** …and the "after" word arrives */
export const labelAfter = keyframes`
  0%, 34% { opacity: 0; }
  40%, 82% { opacity: 1; }
  88%, 100% { opacity: 0; }
`

/** a rail filling down as items arrive (set transform-origin: top) */
export const railFill = keyframes`
  0% { transform: scaleY(0); }
  30%, 84% { transform: scaleY(1); }
  96%, 100% { transform: scaleY(0); }
`

/** a card in a stack arriving in turn; stagger with `delay` */
export const stackArrive = keyframes`
  0% { opacity: 0; transform: translateY(-20px) scale(0.95); }
  12%, 80% { opacity: 1; transform: translateY(0) scale(1); }
  92%, 100% { opacity: 0; transform: translateY(6px) scale(0.98); }
`

/** something dropping in from above and settling (a coin into a wallet, a file into a folder) */
export const dropIn = keyframes`
  0%, 10% { opacity: 0; transform: translateY(-28px); }
  26% { opacity: 1; transform: translateY(2px); }
  30%, 78% { opacity: 1; transform: translateY(0); }
  92%, 100% { opacity: 0; transform: translateY(0); }
`

/** a slow full turn, for sync arrows */
export const spin = keyframes`
  0%, 20% { transform: rotate(0deg); }
  60%, 100% { transform: rotate(360deg); }
`
