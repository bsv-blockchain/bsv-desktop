/**
 * A chat with nothing said yet: an empty dashed bubble where their reply will go, and under it
 * a glass message field with its cursor blinking and a send button waiting. The field drifts up
 * and down slowly.
 * Resting frame: the dashed bubble, the field and the send button, the cursor showing.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { TypingDots } from './bubbles'
import { caretBlink, floatY, loop, SLOW_MS } from './motion'
import { PaperPlaneOutlineIcon } from '../icons'

export function HelloArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={112} />
      <GroundShadow left={56} top={148} width={138} />
      <Center>
        <Box sx={{ position: 'relative', width: 190, height: 124, ...tilt({ rx: 12, ry: -10, rz: -2 }) }}>
          {/* where their reply will land */}
          <Box sx={{ position: 'absolute', left: 0, top: 8, width: 104, height: 44, borderRadius: '14px 14px 14px 4px', border: `1.5px dashed ${c.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <TypingDots />
          </Box>
          {/* your message field */}
          <Box sx={{ position: 'absolute', left: 0, right: 0, top: 70, ...loop(floatY, { duration: SLOW_MS }) }}>
            <GlassCard width={190} height={44} radius={22} glint glintDelay={2400}>
              <Box sx={{ height: '100%', pl: '18px', pr: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Box sx={{ width: 1.5, height: 16, bgcolor: c.ink, ...loop(caretBlink, { duration: 1100, easing: 'steps(1)' }) }} />
                <Bar width={44} height={5} soft />
                <Box sx={{ flex: 1 }} />
                <ArtDot icon={PaperPlaneOutlineIcon} solid size={32} />
              </Box>
            </GlassCard>
          </Box>
        </Box>
      </Center>
    </ArtStage>
  )
}
