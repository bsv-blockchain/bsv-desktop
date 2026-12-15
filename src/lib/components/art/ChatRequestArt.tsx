/**
 * Someone asking to chat: their bubble slides in over the faint shape of another, with their
 * face on it, and a chat mark pops in beside it. `face` is where a real avatar goes (the
 * sender's); without one a plain person mark is drawn.
 * Resting frame: the bubble in place, the chat mark showing.
 */
import type { ReactNode } from 'react'
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt } from './glass'
import { ArtBubble } from './bubbles'
import { cardArrive, EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { ChatbubbleOutlineIcon, PersonIcon } from '../icons'

export function ChatRequestArt({ scale, face }: ArtProps & { face?: ReactNode }) {
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={30} width={150} height={108} />
      <GroundShadow left={58} top={146} width={136} />
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={{ position: 'relative', ...tilt({ rx: 14, ry: 12, rz: 3 }) }}>
            {/* the faint shape of another behind */}
            <Box sx={{ position: 'absolute', left: 12, top: -12, opacity: 0.5 }}>
              <ArtBubble width={140} height={70} side="left" />
            </Box>
            <Box sx={loop(cardArrive, { easing: EASE_OUT })}>
              <ArtBubble width={168} height={84} side="left" glint glintDelay={2600}>
                <Box sx={{ height: '100%', px: '14px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Box sx={{ width: 40, height: 40, flexShrink: 0, display: 'grid', placeItems: 'center' }}>
                    {face ?? <ArtDot icon={PersonIcon} size={40} />}
                  </Box>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <Bar width={62} height={6} />
                    <Bar width={44} height={5} soft />
                    <Bar width={52} height={5} soft />
                  </Box>
                </Box>
              </ArtBubble>
            </Box>
          </Box>
        </Box>
        <Box sx={{ position: 'absolute', right: 22, top: 12, ...loop(popIn, { delay: 300 }) }}>
          <GlassCard width={32} height={32} radius={16}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><ChatbubbleOutlineIcon sx={{ fontSize: 16 }} /></Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
