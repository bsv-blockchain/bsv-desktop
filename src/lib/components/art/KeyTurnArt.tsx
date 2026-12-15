/**
 * "Opening your wallet", in the same glass style as the other pictures, and the sequel to the lock
 * screen's (LockArt): the glass wallet tile with its solid lock badge on the corner. It follows the
 * real opening steps instead of looping one story, so it never locks again while you watch:
 *
 * - 0, reading the wallet: light sweeps across the tile; your key (a solid badge, as in
 *   RestoreArt) waits at the start of a dashed arc whose dashes march towards the lock.
 * - 1, unlocking: the key travels the arc and goes in, the badge takes it with a press, and the
 *   lock opens.
 * - 2, connecting: the open lock turns into a check, the wallet lifts and sends out a ripple, and
 *   the apps it works with arrive on a faint ring that keeps turning; a soft ripple repeats while
 *   it connects.
 *
 * Each step plays its change once on arrival (remounted by `key`), then holds a calm idle. A step
 * reached directly (a fast open) starts from that step's own picture. Reduced motion: the resting
 * frame of the current step.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { EASE_OUT, floatY, loop, SLOW_MS } from './motion'
import { ChatbubbleOutlineIcon, CheckmarkIcon, ImageOutlineIcon, KeyOutlineIcon, LockClosedOutlineIcon, LockOpenOutlineIcon, MusicalNotesOutlineIcon, WalletOutlineIcon } from '../icons'

const W = 280, H = 236, CX = W / 2, CY = H / 2 + 4
const TILE = 84
/** the lock badge's centre, on the tile's top-right corner */
const BADGE = 30
const BX = CX + TILE / 2 + 8 - BADGE / 2, BY = CY - TILE / 2 - 8 + BADGE / 2
/** where the key starts, low on the left */
const KX = CX - 104, KY = CY + 30
/** the key's path: an arc from its start, over the tile's top-left, to the lock */
const DX = BX - KX, DY = BY - KY
/** the middle of the arc, as a share of the way across and up: high and to the left, clear of the tile */
const MX = 0.3, MY = 1.45


const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
const ARC = 'cubic-bezier(0.45, 0, 0.55, 1)'

/** once, on arrival at a step; holds its last frame. Reduced motion: no animation (the base style is the resting frame). */
function once(name: ReturnType<typeof keyframes>, duration: number, { delay = 0, easing = EASE_OUT } = {}) {
  return {
    animation: `${name} ${duration}ms ${easing} ${delay}ms 1 both`,
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  }
}

/** the key waiting at the start of its path: a slow breath */
const keyBreath = keyframes`
  0%, 100% { transform: scale(1); box-shadow: 0 6px 14px -4px var(--shade); }
  50% { transform: scale(1.06); box-shadow: 0 10px 20px -6px var(--shade); }
`
/** the dashes marching towards the lock */
const march = keyframes`
  from { stroke-dashoffset: 18; }
  to { stroke-dashoffset: 0; }
`
/** the key's way along the arc (a lift in the middle), in and gone */
const keyTravel = keyframes`
  0% { opacity: 1; transform: translate(0, 0) scale(1); animation-timing-function: ${ARC}; }
  45% { transform: translate(${DX * MX}px, ${DY * MY}px) scale(1.04); animation-timing-function: ${ARC}; }
  82% { opacity: 1; transform: translate(${DX}px, ${DY}px) scale(0.9); }
  100% { opacity: 0; transform: translate(${DX}px, ${DY}px) scale(0.35); }
`
const pathFade = keyframes`
  0%, 70% { opacity: 1; }
  100% { opacity: 0; }
`
/** the badge takes the key */
const press = keyframes`
  0% { transform: scale(1); }
  40% { transform: scale(0.84); }
  100% { transform: scale(1); }
`
const faceOut = keyframes`
  from { opacity: 1; transform: scale(1) rotate(0deg); }
  to { opacity: 0; transform: scale(0.5) rotate(-30deg); }
`
const faceIn = keyframes`
  from { opacity: 0; transform: scale(0.5) rotate(30deg); }
  to { opacity: 1; transform: scale(1) rotate(0deg); }
`
/** the wallet wakes: a small lift */
const wake = keyframes`
  0% { transform: scale(1); }
  40% { transform: scale(1.07); }
  100% { transform: scale(1); }
`
/** a ring of light leaving the wallet */
const ripple = keyframes`
  0% { opacity: 0.55; transform: scale(0.75); }
  100% { opacity: 0; transform: scale(1.6); }
`
const ringIn = keyframes`
  from { opacity: 0; transform: scale(0.8); }
  to { opacity: 1; transform: scale(1); }
`
const appIn = keyframes`
  from { opacity: 0; transform: scale(0.4); }
  to { opacity: 1; transform: scale(1); }
`
const turn = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`
const turnBack = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(-360deg); }
`
const RING = 92
const APPS = [{ icon: ChatbubbleOutlineIcon, angle: 200 }, { icon: MusicalNotesOutlineIcon, angle: 320 }, { icon: ImageOutlineIcon, angle: 80 }]
const TRAVEL = 1300

export function KeyTurnArt({ scale, step = 0 }: ArtProps & { step?: number }) {
  const c = useArtInk()
  const badge = { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' } as const
  const midX = KX + DX * MX, midY = KY + DY * MY
  const ctrlX = 2 * midX - (KX + BX) / 2, ctrlY = 2 * midY - (KY + BY) / 2
  const iconSx = { fontSize: 16, color: c.onInk }
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={CX - 90} top={CY - 70} width={180} height={140} />
      <GroundShadow left={CX - 52} top={CY + 56} width={104} />

      {/* the apps, arriving round the open wallet on a faint ring that keeps turning */}
      {step >= 2 && <Box key="apps" sx={{ position: 'absolute', left: CX - RING, top: CY - RING, width: RING * 2, height: RING * 2 }}>
        <Box sx={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '1px dashed', borderColor: c.lineSoft, ...once(ringIn, 700, { delay: 250 }) }} />
        <Box sx={{ position: 'absolute', inset: 0, ...loop(turn, { duration: 48000, easing: 'linear' }) }}>
          {APPS.map(({ icon: Icon, angle }, i) => {
            const a = (angle * Math.PI) / 180
            return <Box key={angle} sx={{ position: 'absolute', left: RING + RING * Math.cos(a) - 14, top: RING + RING * Math.sin(a) - 14, ...loop(turnBack, { duration: 48000, easing: 'linear' }) }}>
              <Box sx={once(appIn, 520, { delay: 380 + i * 140, easing: SPRING })}>
                <GlassCard width={28} height={28} radius={14}>
                  <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><Icon sx={{ fontSize: 14, color: c.ink, opacity: 0.7 }} /></Box>
                </GlassCard>
              </Box>
            </Box>
          })}
        </Box>
      </Box>}

      {/* the key's way to the lock, its dashes marching towards it */}
      {step <= 1 && <Box key={`path-${step}`} component="svg" viewBox={`0 0 ${W} ${H}`} sx={{ position: 'absolute', inset: 0, width: W, height: H, overflow: 'visible', ...(step === 1 ? { opacity: 0, ...once(pathFade, TRAVEL) } : {}) }}>
        <Box component="path" d={`M${KX} ${KY} Q${ctrlX} ${ctrlY} ${BX} ${BY}`} fill="none" stroke={c.line} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round"
          sx={loop(march, { duration: 900, easing: 'linear' })} />
      </Box>}

      {/* rings of light as it opens, then softly while it connects */}
      {step >= 2 && <>
        <Box key="burst" sx={{ position: 'absolute', left: CX - 64, top: CY - 64, width: 128, height: 128, borderRadius: '50%', border: `1.5px solid ${c.line}`, opacity: 0, ...once(ripple, 1100) }} />
        <Box key="pulse" sx={{ position: 'absolute', left: CX - 64, top: CY - 64, width: 128, height: 128, borderRadius: '50%', border: `1px solid ${c.lineSoft}`, opacity: 0, ...loop(ripple, { duration: 2400, delay: 1200, easing: EASE_OUT }) }} />
      </>}

      {/* the wallet, with its lock badge */}
      <Box sx={{ position: 'absolute', left: CX - TILE / 2, top: CY - TILE / 2, ...loop(floatY, { duration: SLOW_MS }) }}>
        <Box key={`wake-${step >= 2}`} sx={{ position: 'relative', ...(step >= 2 ? once(wake, 700, { easing: SPRING }) : {}) }}>
          <GlassCard width={TILE} height={TILE} radius={24} glint glintDelay={step === 0 ? 300 : 1800}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
              <WalletOutlineIcon sx={{ fontSize: 40, color: c.ink }} />
            </Box>
          </GlassCard>
          <Box key={`badge-${step}`} sx={{ position: 'absolute', right: -8, top: -8, width: BADGE, height: BADGE, borderRadius: '50%', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}`,
            ...(step === 1 ? once(press, 420, { delay: TRAVEL * 0.8 }) : {}) }}>
            {step === 0 && <Box sx={badge}><LockClosedOutlineIcon sx={iconSx} /></Box>}
            {step === 1 && <>
              <Box sx={{ ...badge, opacity: 0, ...once(faceOut, 220, { delay: TRAVEL * 0.9 }) }}><LockClosedOutlineIcon sx={iconSx} /></Box>
              <Box sx={{ ...badge, ...once(faceIn, 380, { delay: TRAVEL * 0.9 + 120, easing: SPRING }) }}><LockOpenOutlineIcon sx={iconSx} /></Box>
            </>}
            {step >= 2 && <>
              <Box sx={{ ...badge, opacity: 0, ...once(faceOut, 200) }}><LockOpenOutlineIcon sx={iconSx} /></Box>
              <Box sx={{ ...badge, ...once(faceIn, 420, { delay: 120, easing: SPRING }) }}><CheckmarkIcon sx={iconSx} /></Box>
            </>}
          </Box>
        </Box>
      </Box>

      {/* your key: waiting at the start of its path, then on its way in */}
      {step <= 1 && <Box key={`key-${step}`} sx={{ position: 'absolute', left: KX - 15, top: KY - 15, width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink,
        '--shade': c.shadow, boxShadow: `0 6px 14px -4px ${c.shadow}`,
        ...(step === 0 ? loop(keyBreath, { duration: 2400 }) : { opacity: 0, ...once(keyTravel, TRAVEL, { easing: 'linear' }) }) }}>
        <KeyOutlineIcon sx={iconSx} />
      </Box>}
    </ArtStage>
  )
}
