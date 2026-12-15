/**
 * Removing a wallet from this computer: on the left the computer, its key lifting out and fading
 * away; on the right the blockchain, three linked blocks that stay, the middle one holding the
 * coins. What leaves is the key on this machine; what stays is the money on the chain.
 * Resting frame (reduced motion): the key just above the computer, faint; the chain steady.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { loop } from './motion'
import { KeyOutlineIcon, LaptopOutlineIcon, WalletOutlineIcon } from '../icons'

/** the key lifts off the computer and fades, then comes back to start again */
const keyLeaves = keyframes`
  0%, 15%  { opacity: 1; transform: translateY(0) scale(1); }
  55%      { opacity: 0; transform: translateY(-26px) scale(0.85); }
  80%      { opacity: 0; transform: translateY(0) scale(0.85); }
  100%     { opacity: 1; transform: translateY(0) scale(1); }
`
/** the chain's blocks glow in turn: they stay */
const blockGlow = keyframes`
  0%, 100% { opacity: 0.55; }
  50%      { opacity: 1; }
`

export function RemoveWalletArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const block = (icon: boolean, delay: number) => <Box sx={{ ...loop(blockGlow, { duration: 2400, delay }) }}>
    <GlassCard width={40} height={40} radius={10}>
      <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>{icon && <WalletOutlineIcon sx={{ fontSize: 18, color: c.ink }} />}</Box>
    </GlassCard>
  </Box>
  return (
    <ArtStage width={300} height={120} scale={scale}>
      <SoftGlow left={30} top={10} width={240} height={100} opacity={0.06} />
      <GroundShadow left={34} top={102} width={92} />
      <GroundShadow left={168} top={102} width={110} />
      {/* this computer */}
      <Box sx={{ position: 'absolute', left: 36, top: 44 }}>
        <GlassCard width={88} height={56} radius={12}>
          <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><LaptopOutlineIcon sx={{ fontSize: 28, color: c.ink, opacity: 0.7 }} /></Box>
        </GlassCard>
      </Box>
      {/* its key, leaving */}
      <Box sx={{ position: 'absolute', left: 64, top: 14, width: 32, height: 32, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}`,
        ...loop(keyLeaves, { duration: 3200 }), '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: 0.35, transform: 'translateY(-10px)' } }}>
        <KeyOutlineIcon sx={{ fontSize: 17, color: c.onInk }} />
      </Box>
      {/* the blockchain: linked blocks that stay */}
      <Box sx={{ position: 'absolute', left: 168, top: 52, display: 'flex', alignItems: 'center', gap: '6px' }}>
        {block(false, 0)}
        <Box sx={{ width: 6, borderTop: `1.5px solid ${c.line}` }} />
        {block(true, 400)}
        <Box sx={{ width: 6, borderTop: `1.5px solid ${c.line}` }} />
        {block(false, 800)}
      </Box>
    </ArtStage>
  )
}
