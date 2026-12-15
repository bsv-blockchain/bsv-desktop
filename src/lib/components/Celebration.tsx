/**
 * The celebration check, after BSV Browser's Celebration: a white check drawn into a solid
 * success circle (88px, stroke 6, the same geometry as mobile). Used for payments sent, a wallet
 * created and a backup saved. Under reduced motion it is a still check.
 *
 * Decorative: the message beside it says what happened, so the drawing is hidden from assistive tech.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

/** Mobile's motion: ease-out-quint, each beat under 350 ms. */
export const CELEBRATION_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** When the mark has landed (mobile's onDone): the circle settles, then the check finishes drawing. */
export const CELEBRATION_DONE_MS = 700

// Path M26 45 L39 58 L62 32 is about 53.1 long; 54 covers the whole stroke (less leaves a gap at the tip).
const CHECK_LENGTH = 54

const pop = keyframes`
  0% { transform: scale(0.6); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
`
const draw = keyframes`from { stroke-dashoffset: ${CHECK_LENGTH}; } to { stroke-dashoffset: 0; }`

export default function Celebration({ size = 88 }: { size?: number }) {
  return (
    <Box aria-hidden="true" sx={{
      width: size, height: size, display: 'block', flexShrink: 0, color: 'success.main',
      animation: `${pop} 300ms ${CELEBRATION_EASE} both`,
      '& .celebration-check': { strokeDasharray: CHECK_LENGTH, animation: `${draw} 320ms ${CELEBRATION_EASE} 120ms both` },
      '@media (prefers-reduced-motion: reduce)': { animation: 'none', '& .celebration-check': { animation: 'none', strokeDasharray: 'none' } },
    }}>
      <svg width={size} height={size} viewBox="0 0 88 88" fill="none" style={{ display: 'block' }}>
        <circle cx="44" cy="44" r="42" fill="currentColor" />
        <path className="celebration-check" d="M26 45 L39 58 L62 32" stroke="#FFFFFF" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Box>
  )
}
