/**
 * The celebration check, after BSV Browser's Celebration: a check drawn into a success circle.
 * Used in EXACTLY three places: the first payment sent, a wallet created, a backup saved.
 * Everything else gets quiet feedback. Under reduced motion it is a still check.
 *
 * Decorative: the message beside it says what happened, so the drawing is hidden from assistive tech.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

const pop = keyframes`
  0% { transform: scale(0.6); opacity: 0; }
  60% { transform: scale(1.06); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
`
const draw = keyframes`from { stroke-dashoffset: 48; } to { stroke-dashoffset: 0; }`

export default function Celebration({ size = 72 }: { size?: number }) {
  return (
    <Box aria-hidden="true" sx={{
      width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center',
      bgcolor: 'success.main', color: 'success.contrastText',
      boxShadow: theme => `0 12px 28px -8px ${theme.palette.success.main}`,
      animation: `${pop} 420ms cubic-bezier(0.22, 1, 0.36, 1) both`,
      '& path': { strokeDasharray: 48, animation: `${draw} 320ms ease-out 120ms both` },
      '@media (prefers-reduced-motion: reduce)': { animation: 'none', '& path': { animation: 'none', strokeDasharray: 'none' } },
    }}>
      <svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none">
        <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Box>
  )
}
