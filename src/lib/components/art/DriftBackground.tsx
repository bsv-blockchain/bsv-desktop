/**
 * Two soft lights drifting behind a full-window screen, in the ink colour at a few percent: there,
 * not loud. `speed` scales how fast they move (1 = onboarding's slow drift; 3 = a livelier one for a
 * screen that is busy working). Still under reduced motion. Decorative.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

const drift = keyframes`
  0%   { transform: translate3d(0, 0, 0) scale(1) }
  33%  { transform: translate3d(6%, -4%, 0) scale(1.08) }
  66%  { transform: translate3d(-5%, 5%, 0) scale(0.96) }
  100% { transform: translate3d(0, 0, 0) scale(1) }
`

const LIGHTS = [{ left: '-15%', top: '-25%', size: '70vmax', delay: 0, alpha: 0.07 }, { left: '45%', top: '35%', size: '65vmax', delay: -14, alpha: 0.05 }]

export default function DriftBackground({ speed = 1 }: { speed?: number }) {
  return <Box aria-hidden="true" sx={{ position: 'fixed', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 0 }}>
    {LIGHTS.map((light, at) =>
      <Box key={at} sx={{ position: 'absolute', left: light.left, top: light.top, width: light.size, height: light.size, borderRadius: '50%',
        background: theme => `radial-gradient(closest-side, ${theme.palette.mode === 'dark' ? `rgba(255,255,255,${light.alpha})` : `rgba(0,0,0,${light.alpha * 0.8})`}, transparent)`,
        filter: 'blur(20px)', animation: `${drift} ${(36 + at * 8) / speed}s ease-in-out ${light.delay / speed}s infinite`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }} />)}
  </Box>
}
