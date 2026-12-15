/**
 * No contacts yet: two contact cards fan out from a stack (opaque, so the cards don't show through each other), the front one is starred, and a
 * "+" person floats beside it, ready to be added.
 * Resting frame: the stack fanned, the star on, the add mark beside it.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { cardArrive, floatY, loop, popIn, SLOW_MS } from './motion'
import { PersonAddOutlineIcon, PersonIcon, StarIcon } from '../icons'

/**
 * One contact card. The stacked cards are opaque (the glass's solid match), so the ones behind don't
 * show through; a card further back is set back by dimming only what's drawn on it.
 */
function ContactCard({ width = 132, star = false, depth = 0 }: { width?: number; star?: boolean; depth?: number }) {
  const c = useArtInk()
  return <GlassCard width={width} height={52} radius={14} glint={star} glintDelay={2200} sx={{ bgcolor: c.glassOpaque, backdropFilter: 'none' }}>
    <Box sx={{ height: '100%', px: '10px', display: 'flex', alignItems: 'center', gap: '9px', opacity: 1 - depth * 0.25 }}>
      <ArtDot icon={PersonIcon} size={28} solid={star} />
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <Bar width={star ? 56 : 46} height={5} />
        <Bar width={34} height={4} soft />
      </Box>
      {star && <Box sx={{ ...loop(popIn, { delay: 500 }) }}><StarIcon sx={{ fontSize: 14, color: c.ink }} /></Box>}
    </Box>
  </GlassCard>
}

export function ContactsArt({ scale }: ArtProps = {}) {
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={112} />
      <GroundShadow left={56} top={146} width={138} />
      <Center>
        <Box sx={{ position: 'relative', width: 170, height: 128, ...tilt({ rx: 14, ry: -10, rz: -2 }) }}>
          <Box sx={{ position: 'absolute', left: 26, top: 6 }}><ContactCard width={118} depth={2} /></Box>
          <Box sx={{ position: 'absolute', left: 14, top: 36 }}><ContactCard width={126} depth={1} /></Box>
          <Box sx={{ position: 'absolute', left: 0, top: 68, ...loop(cardArrive) }}><ContactCard width={140} star /></Box>
        </Box>
        <Box sx={{ position: 'absolute', right: 26, top: 20, ...loop(floatY, { duration: SLOW_MS }) }}>
          <GlassCard width={36} height={36} radius={18}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><PersonAddOutlineIcon sx={{ fontSize: 18 }} /></Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
