/**
 * "Opening your wallet", in the same glass style as the other pictures, and the sequel to the lock
 * screen's (LockArt): the glass wallet tile with its solid lock badge on the corner. Your key (a
 * solid badge, as in RestoreArt) comes along a dashed arc to the lock and goes in; the lock opens,
 * then turns into a check as the wallet wakes (a small lift and a ripple), and the apps it works
 * with come back round it on a faint ring that turns slowly. Then everything settles back and the
 * loop starts again, all on one beat (CYCLE).
 *
 * Resting frame (reduced motion): the wallet with its lock badge, the key waiting at the start of
 * its path.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { EASE_OUT, floatY, loop, SLOW_MS } from './motion'
import { ChatbubbleOutlineIcon, CheckmarkIcon, ImageOutlineIcon, KeyOutlineIcon, LockClosedOutlineIcon, LockOpenOutlineIcon, MusicalNotesOutlineIcon, WalletOutlineIcon } from '../icons'

const CYCLE = 4800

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

/** the key: appears, travels along its arc (a lift in the middle), and goes into the lock */
const keyTravel = keyframes`
  0%, 6% { opacity: 0; transform: translate(0, 0) scale(0.7); }
  14% { opacity: 1; transform: translate(0, 0) scale(1); animation-timing-function: cubic-bezier(0.45, 0, 0.55, 1); }
  26% { transform: translate(${DX * MX}px, ${DY * MY}px) scale(1); animation-timing-function: cubic-bezier(0.45, 0, 0.55, 1); }
  38% { opacity: 1; transform: translate(${DX}px, ${DY}px) scale(1); }
  44%, 100% { opacity: 0; transform: translate(${DX}px, ${DY}px) scale(0.4); }
`
/** the path it follows, drawn while the key is on its way */
const pathShow = keyframes`
  0%, 8% { opacity: 0; }
  16%, 36% { opacity: 1; }
  46%, 100% { opacity: 0; }
`
/** the badge's three faces: locked, then open as the key turns, then the check */
const faceLocked = keyframes`
  0%, 40% { opacity: 1; transform: scale(1); }
  44% { opacity: 0; transform: scale(0.6); }
  92% { opacity: 0; transform: scale(0.6); }
  98%, 100% { opacity: 1; transform: scale(1); }
`
const faceOpen = keyframes`
  0%, 40% { opacity: 0; transform: scale(0.6); }
  45% { opacity: 1; transform: scale(1.12); }
  48%, 54% { opacity: 1; transform: scale(1); }
  58%, 100% { opacity: 0; transform: scale(0.6); }
`
const faceCheck = keyframes`
  0%, 55% { opacity: 0; transform: scale(0.5); }
  61% { opacity: 1; transform: scale(1.14); }
  65%, 86% { opacity: 1; transform: scale(1); }
  92%, 100% { opacity: 0; transform: scale(0.6); }
`
/** the badge takes the key with a small press */
const badgePress = keyframes`
  0%, 37% { transform: scale(1); }
  41% { transform: scale(0.88); }
  46%, 100% { transform: scale(1); }
`
/** the wallet wakes: a small lift as it opens */
const wake = keyframes`
  0%, 56% { transform: scale(1); }
  62% { transform: scale(1.06); }
  70%, 100% { transform: scale(1); }
`
/** a ring of light leaving the wallet as it opens (rests hidden) */
const openRipple = keyframes`
  0%, 56% { opacity: 0; transform: scale(0.7); }
  60% { opacity: 0.5; transform: scale(0.8); }
  80%, 100% { opacity: 0; transform: scale(1.5); }
`
/** the apps coming back round it once it's open */
const appsBack = keyframes`
  0%, 58% { opacity: 0; transform: scale(0.86); }
  70%, 88% { opacity: 1; transform: scale(1); }
  98%, 100% { opacity: 0; transform: scale(0.94); }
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

export function KeyTurnArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const beat = (name: ReturnType<typeof keyframes>, easing = EASE_OUT) => loop(name, { duration: CYCLE, easing })
  const badge = { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' } as const
  // the arc the key follows, through the same middle point as its keyframes
  const midX = KX + DX * MX, midY = KY + DY * MY
  const ctrlX = 2 * midX - (KX + BX) / 2, ctrlY = 2 * midY - (KY + BY) / 2
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={CX - 90} top={CY - 70} width={180} height={140} />
      <GroundShadow left={CX - 52} top={CY + 56} width={104} />

      {/* the apps, back round the wallet once it's open, on a faint ring that turns slowly */}
      <Box sx={{ position: 'absolute', left: CX - RING, top: CY - RING, width: RING * 2, height: RING * 2, opacity: 0, ...beat(appsBack) }}>
        <Box sx={{ width: '100%', height: '100%', borderRadius: '50%', border: '1px dashed', borderColor: c.lineSoft, ...loop(turn, { duration: 48000, easing: 'linear' }) }}>
          {APPS.map(({ icon: Icon, angle }) => {
            const a = (angle * Math.PI) / 180
            return <Box key={angle} sx={{ position: 'absolute', left: RING + RING * Math.cos(a) - 14, top: RING + RING * Math.sin(a) - 14, ...loop(turnBack, { duration: 48000, easing: 'linear' }) }}>
              <GlassCard width={28} height={28} radius={14}>
                <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><Icon sx={{ fontSize: 14, color: c.ink, opacity: 0.7 }} /></Box>
              </GlassCard>
            </Box>
          })}
        </Box>
      </Box>

      {/* the key's way to the lock */}
      <Box component="svg" viewBox={`0 0 ${W} ${H}`} sx={{ position: 'absolute', inset: 0, width: W, height: H, overflow: 'visible', opacity: 0, ...beat(pathShow, 'linear') }}>
        <path d={`M${KX} ${KY} Q${ctrlX} ${ctrlY} ${BX} ${BY}`} fill="none" stroke={c.line} strokeWidth="1.5" strokeDasharray="4 5" strokeLinecap="round" />
      </Box>

      {/* the ring of light as it opens */}
      <Box sx={{ position: 'absolute', left: CX - 64, top: CY - 64, width: 128, height: 128, borderRadius: '50%', border: `1.5px solid ${c.line}`, opacity: 0, ...beat(openRipple) }} />

      {/* the wallet, with its lock badge */}
      <Box sx={{ position: 'absolute', left: CX - TILE / 2, top: CY - TILE / 2, ...loop(floatY, { duration: SLOW_MS }) }}>
        <Box sx={{ position: 'relative', ...beat(wake) }}>
          <GlassCard width={TILE} height={TILE} radius={24} glint glintDelay={1800}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
              <WalletOutlineIcon sx={{ fontSize: 40, color: c.ink }} />
            </Box>
          </GlassCard>
          <Box sx={{ position: 'absolute', right: -8, top: -8, width: BADGE, height: BADGE, borderRadius: '50%', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}`, ...beat(badgePress) }}>
            <Box sx={{ ...badge, ...beat(faceLocked) }}><LockClosedOutlineIcon sx={{ fontSize: 16, color: c.onInk }} /></Box>
            <Box sx={{ ...badge, opacity: 0, ...beat(faceOpen) }}><LockOpenOutlineIcon sx={{ fontSize: 16, color: c.onInk }} /></Box>
            <Box sx={{ ...badge, opacity: 0, ...beat(faceCheck) }}><CheckmarkIcon sx={{ fontSize: 16, color: c.onInk }} /></Box>
          </Box>
        </Box>
      </Box>

      {/* your key, on its way (it waits at the start of its path when nothing moves) */}
      <Box sx={{ position: 'absolute', left: KX - 15, top: KY - 15, width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}`,
        ...beat(keyTravel, 'linear') }}>
        <KeyOutlineIcon sx={{ fontSize: 16, color: c.onInk }} />
      </Box>
    </ArtStage>
  )
}
