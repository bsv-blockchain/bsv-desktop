/**
 * Switching networks, in a picture: the network you're leaving on the left, the one you're
 * going to on the right (each a glass tile with its network's icon), and your wallet, a small
 * card, crossing over on a dashed path from one to the other. While it travels, rings spread
 * from the arriving tile and its edge lights up; the leaving tile dims.
 *
 * Resting frame (reduced motion): the wallet card sits beside the new network's tile, the old
 * one dimmed, no rings.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'
import NetworkIcon from '../NetworkIcon'
import { WalletOutlineIcon } from '../icons'
import { type ArtProps, ArtStage, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { floatY, loop, LOOP_MS, ripple, SLOW_MS } from './motion'

const W = 280, H = 176
const TILE = 72
const FROM = { left: 28, top: 52 }
const TO = { left: W - 28 - TILE, top: 52 }
/** the wallet card's path: lifts off the left tile, arcs over, lands by the right one */
const SPAN = TO.left - FROM.left

const cross = keyframes`
  0%   { opacity: 0; transform: translate(0px, 0px) rotate(-6deg); }
  10%  { opacity: 1; transform: translate(0px, -6px) rotate(-6deg); }
  50%  { opacity: 1; transform: translate(${SPAN / 2}px, -34px) rotate(0deg); }
  82%  { opacity: 1; transform: translate(${SPAN}px, -6px) rotate(6deg); }
  92%, 100% { opacity: 0; transform: translate(${SPAN}px, 0px) rotate(6deg); }
`
const arrive = keyframes`
  0%, 55%  { box-shadow: 0 0 0 0 rgba(0,0,0,0); }
  80%      { box-shadow: 0 0 0 3px var(--switch-ring); }
  100%     { box-shadow: 0 0 0 0 rgba(0,0,0,0); }
`

export function NetworkSwitchArt({ from, to, scale }: ArtProps & { from?: string, to: string }) {
  const c = useArtInk()
  const tile = (network: string | undefined, leaving: boolean) => (
    <GlassCard width={TILE} height={TILE} radius={18} glint={!leaving} glintDelay={1600}
      sx={leaving ? { opacity: 0.55 } : { '--switch-ring': c.line, ...loop(arrive, { duration: LOOP_MS }), '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }}>
      <Center>
        <Box sx={{ width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: leaving ? 'transparent' : c.ink, border: leaving ? `1.5px solid ${c.line}` : 'none' }}>
          <NetworkIcon network={network ?? 'main'} sx={{ fontSize: 19, color: leaving ? c.ink : c.onInk, opacity: leaving ? 0.7 : 1 }} />
        </Box>
      </Center>
    </GlassCard>
  )

  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={20} top={18} width={240} height={130} />
      <GroundShadow left={FROM.left + 6} top={FROM.top + TILE + 12} width={TILE - 12} />
      <GroundShadow left={TO.left + 6} top={TO.top + TILE + 12} width={TILE - 12} />

      {/* the way across: a dashed arc between the two tiles */}
      <Box component="svg" aria-hidden viewBox={`0 0 ${W} ${H}`} sx={{ position: 'absolute', inset: 0, width: W, height: H, overflow: 'visible' }}>
        <path d={`M ${FROM.left + TILE - 4} ${FROM.top + 18} Q ${W / 2} ${FROM.top - 34} ${TO.left + 4} ${TO.top + 18}`} fill="none" stroke={c.line} strokeWidth={1.5} strokeDasharray="4 5" strokeLinecap="round" />
      </Box>

      {/* the network you're leaving */}
      <Box sx={{ position: 'absolute', ...FROM, ...loop(floatY, { duration: SLOW_MS, delay: 400 }) }}>{tile(from, true)}</Box>

      {/* the network you're going to, with rings while the wallet opens there */}
      <Box sx={{ position: 'absolute', ...TO, ...loop(floatY, { duration: SLOW_MS }) }}>
        {[0, 1600].map(delay => (
          <Box key={delay} aria-hidden sx={{ position: 'absolute', left: -8, top: -8, width: TILE + 16, height: TILE + 16, borderRadius: '24px', border: `1.5px solid ${c.ink}`, opacity: 0,
            ...loop(ripple, { duration: 3200, delay, easing: 'ease-out' }),
            '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: 0 } }} />
        ))}
        {tile(to, false)}
      </Box>

      {/* your wallet, crossing over */}
      <Box sx={{ position: 'absolute', left: FROM.left + TILE / 2 - 17, top: FROM.top + 8, opacity: 0, ...loop(cross, { duration: LOOP_MS }),
        '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: 1, transform: `translate(${SPAN - 26}px, -14px) rotate(6deg)` } }}>
        <Box sx={{ width: 34, height: 24, borderRadius: '7px', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 8px 16px -6px ${c.shadow}` }}>
          <WalletOutlineIcon sx={{ fontSize: 14, color: c.onInk }} />
        </Box>
      </Box>
    </ArtStage>
  )
}
