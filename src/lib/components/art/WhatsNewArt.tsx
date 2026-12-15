/**
 * The "What's new" sheet's header: the app's icon tile (black with the white mark, as the app icon
 * is) floating in a soft pool of light, its version on a white chip, and a few sparkles twinkling
 * around it. Always dark, like the icon, so the sheet's white handle and close button read on it.
 * Reduced motion: still, with every sparkle showing.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import AppLogo from '../AppLogo'

const float = keyframes`
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
`
const twinkle = keyframes`
  0%, 100% { opacity: 0; transform: scale(0.3) rotate(0deg); }
  30%, 55% { opacity: 1; transform: scale(1) rotate(45deg); }
`
const chipIn = keyframes`
  0% { opacity: 0; transform: translateY(6px) scale(0.8); }
  70% { opacity: 1; transform: translateY(-1px) scale(1.04); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
`
const still = { '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: 1 } }

/** a four-point star */
function Sparkle({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24"><path d="M12 0 C13 7.5 16.5 11 24 12 C16.5 13 13 16.5 12 24 C11 16.5 7.5 13 0 12 C7.5 11 11 7.5 12 0 Z" fill="#fff" /></svg>
}

const SPARKLES = [
  { left: '30%', top: '24%', size: 14, delay: 0 },
  { left: '67%', top: '20%', size: 10, delay: 700 },
  { left: '73%', top: '62%', size: 16, delay: 1400 },
  { left: '25%', top: '66%', size: 9, delay: 2100 },
  { left: '41%', top: '12%', size: 7, delay: 2800 },
  { left: '58%', top: '78%', size: 8, delay: 1000 },
]

export default function WhatsNewArt({ version }: { version?: string }) {
  return <Box aria-hidden="true" sx={{ position: 'relative', height: 176, overflow: 'hidden',
    background: 'radial-gradient(60% 90% at 50% 45%, #2b2b2b 0%, #141414 55%, #0b0b0b 100%)' }}>
    {/* the pool of light the tile floats in */}
    <Box sx={{ position: 'absolute', left: '50%', top: '48%', width: 260, height: 160, transform: 'translate(-50%, -50%)', background: 'radial-gradient(50% 50% at 50% 50%, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0) 100%)' }} />
    {SPARKLES.map((sparkle, index) => <Box key={index} sx={{ position: 'absolute', left: sparkle.left, top: sparkle.top, lineHeight: 0, opacity: 0,
      animation: `${twinkle} 3.6s ease-in-out ${sparkle.delay}ms infinite`, ...still }}><Sparkle size={sparkle.size} /></Box>)}
    <Box sx={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}>
      <Box sx={{ animation: `${float} 4.8s ease-in-out infinite`, ...still }}>
        <Box sx={{ position: 'relative', width: 84, height: 84, borderRadius: '22px', display: 'grid', placeItems: 'center',
          background: 'linear-gradient(160deg, #2e2e2e 0%, #0d0d0d 100%)',
          boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.16), inset 0 1px 0 rgba(255,255,255,0.12), 0 18px 36px -12px rgba(0,0,0,0.8)' }}>
          <AppLogo size={58} color="#fff" />
          {version && <Box sx={{ position: 'absolute', right: -26, bottom: -10, px: 1, height: 22, borderRadius: 11, display: 'grid', placeItems: 'center',
            bgcolor: '#fff', color: '#0d0d0d', fontSize: 11, fontWeight: 700, letterSpacing: '0.01em', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
            boxShadow: '0 6px 14px -4px rgba(0,0,0,0.6)', animation: `${chipIn} 520ms cubic-bezier(0.34, 1.56, 0.64, 1) 200ms both`, ...still }}>v{version}</Box>}
        </Box>
      </Box>
    </Box>
  </Box>
}
