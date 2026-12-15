/**
 * Collectibles, with none yet: three glass cards fanned out like a hand of trading cards, each
 * with a picture frame and a number line; a diamond badge pops in on the front one.
 * Resting frame: the fan with its badge showing.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, Bar, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { DiamondOutlineIcon, ImageOutlineIcon } from '../icons'

function Card({ rotate, left, top, front = false }: { rotate: number; left: number; top: number; front?: boolean }) {
  const c = useArtInk()
  return (
    <Box sx={{ position: 'absolute', left, top, transform: `rotate(${rotate}deg)`, transformOrigin: 'bottom center' }}>
      <GlassCard width={78} height={104} radius={12} glint={front} glintDelay={2200}>
        <Box sx={{ p: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <Box sx={{ height: 58, borderRadius: '8px', bgcolor: c.lineSoft, display: 'grid', placeItems: 'center' }}>
            <ImageOutlineIcon sx={{ fontSize: 20, color: c.ink, opacity: front ? 0.7 : 0.35 }} />
          </Box>
          <Bar width={44} soft={!front} />
          <Bar width={24} soft />
        </Box>
      </GlassCard>
    </Box>
  )
}

export function CollectiblesArt({ scale }: ArtProps = {}) {
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={46} top={20} width={158} height={130} />
      <GroundShadow left={70} top={146} width={110} />
      <Box sx={{ position: 'absolute', inset: 0, ...loop(floatY, { duration: SLOW_MS }) }}>
        <Card rotate={-14} left={58} top={36} />
        <Card rotate={12} left={114} top={36} />
        <Card rotate={0} left={86} top={28} front />
        <Box sx={{ position: 'absolute', left: 150, top: 18, ...loop(popIn, { delay: 400, easing: EASE_OUT }) }}>
          <ArtDot icon={DiamondOutlineIcon} size={26} solid />
        </Box>
      </Box>
    </ArtStage>
  )
}
