/**
 * A chat waiting on someone: you on the left, them on the right, a dashed link between with a
 * small clock on it and a dot travelling along it, asking. Three moments:
 *
 * - person: you and the person you asked (a person, drawn as an unfilled disc, still to answer).
 * - device: this computer and your other device, which has to add this one.
 * - ended: the link is broken (a slashed gap), the far side faded, nothing travels.
 *
 * Resting frame (reduced motion): the link with the clock on it, no dot (ended: the gap).
 */
import type { ReactNode } from 'react'
import { Box } from '@mui/material'

import { type ArtProps, ArtDot, ArtStage, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { fadeHint, floatY, loop, LOOP_MS, SLOW_MS, travel } from './motion'
import { CloseIcon, LaptopOutlineIcon, PersonIcon, PhonePortraitOutlineIcon, TimeOutlineIcon } from '../icons'

export type HandshakeMode = 'person' | 'device' | 'ended'

const W = 250, H = 172
const DISC = 58
const LEFT = 22
const RIGHT = W - 22 - DISC
const MID = 86
const LINE = { left: LEFT + DISC + 8, width: RIGHT - (LEFT + DISC) - 16 }
const across = travel(LINE.width - 8)

/** `you` and `them`: real avatars for the two discs (an icon when absent). */
export function HandshakeArt({ mode = 'person', scale, you, them }: ArtProps & { mode?: HandshakeMode; you?: ReactNode; them?: ReactNode }) {
  const c = useArtInk()
  const ended = mode === 'ended'
  const Left = mode === 'device' ? LaptopOutlineIcon : PersonIcon
  const Right = mode === 'device' ? PhonePortraitOutlineIcon : PersonIcon
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={24} top={34} width={202} height={104} />
      <GroundShadow left={LEFT - 2} top={MID + DISC / 2 + 14} width={DISC + 4} />
      <GroundShadow left={RIGHT - 2} top={MID + DISC / 2 + 14} width={DISC + 4} />

      {/* you */}
      <Box sx={{ position: 'absolute', left: LEFT, top: MID - DISC / 2, ...loop(floatY, { duration: SLOW_MS }) }}>
        <GlassCard width={DISC} height={DISC} radius={DISC / 2} glint={!ended} glintDelay={1400}>
          <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>{you ?? <ArtDot icon={Left} solid size={34} />}</Box>
        </GlassCard>
      </Box>

      {/* the link */}
      {ended ? <>
        <Box sx={{ position: 'absolute', left: LINE.left, top: MID, width: LINE.width / 2 - 13, borderTop: `1.5px dashed ${c.line}` }} />
        <Box sx={{ position: 'absolute', left: LINE.left + LINE.width / 2 + 13, top: MID, width: LINE.width / 2 - 13, borderTop: `1.5px dashed ${c.line}` }} />
        <Box sx={{ position: 'absolute', left: LINE.left + LINE.width / 2 - 11, top: MID - 11, width: 22, height: 22, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.lineSoft, ...loop(fadeHint, { duration: SLOW_MS }) }}>
          <CloseIcon sx={{ fontSize: 12, color: c.ink, opacity: 0.7 }} />
        </Box>
      </> : <>
        <Box sx={{ position: 'absolute', left: LINE.left, top: MID, width: LINE.width, borderTop: `1.5px dashed ${c.line}` }} />
        {/* the ask, going across (rests hidden) */}
        <Box sx={{ position: 'absolute', left: LINE.left, top: MID - 4, width: 8, height: 8, borderRadius: '50%', bgcolor: c.ink, opacity: 0, ...loop(across, { duration: LOOP_MS }) }} />
        <Box sx={{ position: 'absolute', left: LINE.left + LINE.width / 2 - 13, top: MID - 13, ...loop(floatY, { duration: SLOW_MS, delay: 400 }) }}>
          <GlassCard width={26} height={26} radius={13}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><TimeOutlineIcon sx={{ fontSize: 15, color: c.ink }} /></Box>
          </GlassCard>
        </Box>
      </>}

      {/* them: not there yet (an unfilled disc inside a dashed ring), or gone */}
      <Box sx={{ position: 'absolute', left: RIGHT, top: MID - DISC / 2, opacity: ended ? 0.5 : 1, ...loop(floatY, { duration: SLOW_MS, delay: 700 }) }}>
        <Box sx={{ position: 'absolute', inset: -5, borderRadius: '50%', border: `1.5px dashed ${c.line}` }} />
        <GlassCard width={DISC} height={DISC} radius={DISC / 2}>
          <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', ...(them && !ended ? { opacity: 0.85 } : {}) }}>{them ?? <ArtDot icon={Right} size={34} />}</Box>
        </GlassCard>
      </Box>
    </ArtStage>
  )
}
