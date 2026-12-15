/**
 * A chat being set up: two keys drift in from either side towards a glass padlock, the padlock
 * closes as they arrive and a ring spreads from it. The keys are the ones the two sides swap so
 * only they can read the chat.
 * Resting frame: the padlock closed, a key on each side.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { floatY, labelAfter, labelBefore, loop, LOOP_MS, ripple, SLOW_MS } from './motion'
import { KeyOutlineIcon, LockClosedOutlineIcon, LockOpenOutlineIcon } from '../icons'

/** a key coming in from one side, into the lock, and gone as the lock closes */
const keyIn = (dir: 1 | -1) => keyframes`
  0%, 4% { opacity: 0; transform: translateX(${-dir * 12}px) scale(0.8); }
  14% { opacity: 1; transform: translateX(0) scale(1); }
  34% { opacity: 1; transform: translateX(${dir * 50}px) scale(1); }
  40%, 100% { opacity: 0; transform: translateX(${dir * 58}px) scale(0.5); }
`
const keyInLeft = keyIn(1)
const keyInRight = keyIn(-1)

export function SecuringArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const key = (side: 'left' | 'right') => (
    <Box sx={{ position: 'absolute', top: 70, [side]: 34, ...loop(side === 'left' ? keyInLeft : keyInRight, { duration: LOOP_MS }) }}>
      <Box sx={{ width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}` }}>
        <KeyOutlineIcon sx={{ fontSize: 16, color: c.onInk, transform: side === 'left' ? 'none' : 'scaleX(-1)' }} />
      </Box>
    </Box>
  )
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={112} />
      <GroundShadow left={74} top={144} width={102} />
      {key('left')}
      {key('right')}
      <Center>
        <Box sx={{ position: 'relative', ...loop(floatY, { duration: SLOW_MS }) }}>
          <Box aria-hidden sx={{ position: 'absolute', inset: -8, borderRadius: '30px', border: `1.5px solid ${c.ink}`, opacity: 0, ...loop(ripple, { duration: LOOP_MS, delay: 1900, easing: 'ease-out' }) }} />
          <GlassCard width={84} height={84} radius={24} glint glintDelay={2600}>
            <Box sx={{ position: 'relative', width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
              {/* open at first, closing as the keys arrive (rests closed) */}
              <LockOpenOutlineIcon sx={{ position: 'absolute', fontSize: 38, color: c.ink, opacity: 0, ...loop(labelBefore, { duration: LOOP_MS }) }} />
              <LockClosedOutlineIcon sx={{ fontSize: 38, color: c.ink, ...loop(labelAfter, { duration: LOOP_MS }) }} />
            </Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
