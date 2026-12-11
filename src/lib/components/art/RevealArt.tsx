/**
 * Certificate details shown to someone, none yet: on the left a glass certificate card (a seal and
 * its lines of detail), on the right a person, a dashed line between them. One detail lifts off
 * the card as a small chip with an eye, crosses to the person and settles, and the person gets a
 * check; then it fades and starts again. Only that one line goes: the rest stay on the card.
 *
 * Resting frame (reduced motion): the card and the person, nothing crossing.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { floatY, loop, LOOP_MS, popIn, SLOW_MS, travel } from './motion'
import { CheckmarkIcon, EyeOutlineIcon, PersonCircleOutlineIcon, RibbonOutlineIcon } from '../icons'

const W = 270, H = 170
const LINK = 64
const cross = travel(LINK + 30)

export function RevealArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={30} top={30} width={210} height={110} />
      <GroundShadow left={22} top={138} width={96} />
      <GroundShadow left={180} top={130} width={66} />

      {/* the certificate */}
      <Box sx={{ position: 'absolute', left: 22, top: 30, ...loop(floatY, { duration: SLOW_MS }) }}>
        <GlassCard width={96} height={108} radius={12} glint glintDelay={1400}>
          <Box sx={{ p: '12px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Box sx={{ width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink }}>
              <RibbonOutlineIcon sx={{ fontSize: 13, color: c.onInk }} />
            </Box>
            <Bar width={60} height={5} />
            <Bar width={52} height={5} soft />
            <Bar width={66} height={5} soft />
            <Bar width={40} height={5} soft />
          </Box>
        </GlassCard>
      </Box>

      {/* the way across */}
      <Box sx={{ position: 'absolute', left: 124, top: 84, width: LINK - 4, borderTop: `1.5px dashed ${c.line}` }} />

      {/* the one detail, crossing */}
      <Box sx={{ position: 'absolute', left: 92, top: 72, opacity: 0, ...loop(cross, { duration: LOOP_MS }) }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '4px', height: 24, px: '8px', borderRadius: 12, bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}` }}>
          <EyeOutlineIcon sx={{ fontSize: 12, color: c.onInk }} />
          <Box sx={{ width: 22, height: 4, borderRadius: 2, bgcolor: c.onInk, opacity: 0.8 }} />
        </Box>
      </Box>

      {/* the person, and the check once it's arrived */}
      <Box sx={{ position: 'absolute', left: 186, top: 50, ...loop(floatY, { duration: SLOW_MS, delay: 600 }) }}>
        <Box sx={{ position: 'relative' }}>
          <GlassCard width={56} height={72} radius={14}>
            <Center><PersonCircleOutlineIcon sx={{ fontSize: 28, color: c.ink, opacity: 0.8 }} /></Center>
          </GlassCard>
          <Box sx={{ position: 'absolute', right: -8, top: -8, width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 4px 10px -3px ${c.shadow}`,
            ...loop(popIn, { duration: LOOP_MS, delay: 900 }) }}>
            <CheckmarkIcon sx={{ fontSize: 13, color: c.onInk }} />
          </Box>
        </Box>
      </Box>
    </ArtStage>
  )
}
