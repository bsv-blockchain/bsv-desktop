/**
 * Restoring a wallet, the reverse of RemoveWalletArt: on the left what you kept (the written phrase,
 * two of your three shares, or a wallet data file), on the right this computer. Your key travels
 * from one to the other along a dashed line and the computer wakes with a check.
 * Resting frame (reduced motion): the key arrived, the computer showing its check.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, Bar, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { loop } from './motion'
import { CheckmarkIcon, DocumentTextOutlineIcon, KeyOutlineIcon, LaptopOutlineIcon } from '../icons'

const CYCLE = 4200
const TRAVEL = 118

/** the key leaves what you kept, crosses, and settles into the computer */
const keyTravels = keyframes`
  0%, 12%  { opacity: 0; transform: translateX(0) scale(0.8); }
  22%      { opacity: 1; transform: translateX(0) scale(1); }
  58%      { opacity: 1; transform: translateX(${TRAVEL}px) scale(1); }
  68%, 100% { opacity: 0; transform: translateX(${TRAVEL}px) scale(0.7); }
`
const wake = keyframes`
  0%, 58% { transform: scale(1); }
  64%     { transform: scale(1.06); }
  72%, 100% { transform: scale(1); }
`
const checkIn = keyframes`
  0%, 60%  { opacity: 0; transform: scale(0.4); }
  68%, 92% { opacity: 1; transform: scale(1); }
  100%     { opacity: 0; transform: scale(0.8); }
`

export type RestoreSource = 'phrase' | 'shares' | 'file'

export function RestoreArt({ scale, source = 'phrase' }: ArtProps & { source?: RestoreSource }) {
  const c = useArtInk()
  const still = { '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }

  const kept = source === 'shares'
    // two of three shares: the third faint, as only two are needed
    ? <Box sx={{ display: 'flex', gap: '5px' }}>
        {[1, 1, 0.35].map((opacity, index) => <Box key={index} sx={{ opacity }}>
          <GlassCard width={24} height={34} radius={6}>
            <Box sx={{ p: '6px 5px', display: 'flex', flexDirection: 'column', gap: '4px' }}><Bar width={13} height={3} /><Bar width={10} height={3} soft /><Bar width={12} height={3} soft /></Box>
          </GlassCard>
        </Box>)}
      </Box>
    : source === 'file'
      ? <GlassCard width={58} height={70} radius={10}>
          <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><DocumentTextOutlineIcon sx={{ fontSize: 28, color: c.ink, opacity: 0.7 }} /></Box>
        </GlassCard>
      // the written phrase: a slip of paper with its lines of words
      : <GlassCard width={74} height={58} radius={10}>
          <Box sx={{ p: '10px 10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <Bar width={52} height={4} /><Bar width={44} height={4} soft /><Bar width={50} height={4} soft /><Bar width={30} height={4} soft />
          </Box>
        </GlassCard>

  return (
    <ArtStage width={300} height={120} scale={scale}>
      <SoftGlow left={30} top={10} width={240} height={100} opacity={0.06} />
      <GroundShadow left={30} top={102} width={96} />
      <GroundShadow left={176} top={102} width={96} />
      {/* what you kept */}
      <Box sx={{ position: 'absolute', left: 30, width: 96, top: 28, height: 70, display: 'grid', placeItems: 'center' }}>{kept}</Box>
      {/* the way across */}
      <Box sx={{ position: 'absolute', left: 128, top: 62, width: 46, borderTop: `1.5px dashed ${c.line}` }} />
      {/* your key, travelling */}
      <Box sx={{ position: 'absolute', left: 62, top: 46, width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}`,
        opacity: 0, ...loop(keyTravels, { duration: CYCLE }), ...still }}>
        <KeyOutlineIcon sx={{ fontSize: 16, color: c.onInk }} />
      </Box>
      {/* this computer, waking with a check */}
      <Box sx={{ position: 'absolute', left: 180, top: 40, ...loop(wake, { duration: CYCLE }) }}>
        <Box sx={{ position: 'relative' }}>
          <GlassCard width={88} height={56} radius={12}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><LaptopOutlineIcon sx={{ fontSize: 28, color: c.ink, opacity: 0.7 }} /></Box>
          </GlassCard>
          <Box sx={{ position: 'absolute', right: -8, top: -8, width: 24, height: 24, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 4px 10px -3px ${c.shadow}`,
            ...loop(checkIn, { duration: CYCLE }), ...still }}>
            <CheckmarkIcon sx={{ fontSize: 14, color: c.onInk }} />
          </Box>
        </Box>
      </Box>
    </ArtStage>
  )
}
