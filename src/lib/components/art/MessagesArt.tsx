/**
 * Messages, with no chats yet (and "pick a chat"): a glass bubble from someone arrives, a solid
 * ink reply follows it, and a small lock pops in beside them, because the chats are private.
 * Resting frame: both bubbles in place, the lock showing.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { ArtBubble, InkBar } from './bubbles'
import { cardArrive, EASE_OUT, loop, popIn } from './motion'
import { LockClosedOutlineIcon, PersonIcon } from '../icons'

export function MessagesArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={112} />
      <GroundShadow left={56} top={148} width={138} />
      <Center>
        <Box sx={{ position: 'relative', width: 190, height: 124, ...tilt({ rx: 12, ry: -10, rz: -2 }) }}>
          {/* theirs, arriving */}
          <Box sx={{ position: 'absolute', left: 0, top: 6, ...loop(cardArrive, { easing: EASE_OUT }) }}>
            <ArtBubble width={132} height={56} side="left" glint glintDelay={2600}>
              <Box sx={{ height: '100%', px: '12px', display: 'flex', alignItems: 'center', gap: '9px' }}>
                <ArtDot icon={PersonIcon} size={26} />
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                  <Bar width={54} height={5} />
                  <Bar width={36} height={4} soft />
                </Box>
              </Box>
            </ArtBubble>
          </Box>
          {/* yours, a moment later */}
          <Box sx={{ position: 'absolute', right: 0, top: 74, ...loop(cardArrive, { easing: EASE_OUT, delay: 900 }) }}>
            <ArtBubble width={106} height={42} side="right" solid>
              <Box sx={{ height: '100%', px: '14px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '6px' }}>
                <InkBar width={60} />
                <InkBar width={38} height={4} soft />
              </Box>
            </ArtBubble>
          </Box>
        </Box>
        {/* private */}
        <Box sx={{ position: 'absolute', right: 24, top: 18, ...loop(popIn, { delay: 500 }) }}>
          <GlassCard width={32} height={32} radius={16}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><LockClosedOutlineIcon sx={{ fontSize: 16, color: c.ink }} /></Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
