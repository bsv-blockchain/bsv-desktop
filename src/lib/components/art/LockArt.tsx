/**
 * The lock screen: your wallet, locked, with the apps it works with around it (after the /build
 * hero of create-bsv-app). A glass wallet tile sits in the middle with a solid lock badge on its
 * corner; two faint rings of app bubbles turn slowly around it in opposite directions, each
 * bubble staying upright. Under reduced motion everything holds still in its resting place.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { type ArtProps, ArtStage, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { floatY, loop, SLOW_MS } from './motion'
import {
  BagOutlineIcon, CameraOutlineIcon, ChatbubbleOutlineIcon, DocumentTextOutlineIcon, GameControllerOutlineIcon,
  GlobeOutlineIcon, ImageOutlineIcon, LockClosedOutlineIcon, MusicalNotesOutlineIcon, PeopleOutlineIcon, WalletOutlineIcon,
} from '../icons'

const turn = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`
const turnBack = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(-360deg); }
`

type Ring = { radius: number; duration: number; reverse?: boolean; apps: { icon: typeof BagOutlineIcon; angle: number }[] }
const RINGS: Ring[] = [
  { radius: 86, duration: 48000, apps: [
    { icon: ChatbubbleOutlineIcon, angle: 20 },
    { icon: MusicalNotesOutlineIcon, angle: 140 },
    { icon: ImageOutlineIcon, angle: 260 },
  ] },
  { radius: 122, duration: 72000, reverse: true, apps: [
    { icon: GameControllerOutlineIcon, angle: 0 },
    { icon: BagOutlineIcon, angle: 72 },
    { icon: PeopleOutlineIcon, angle: 144 },
    { icon: DocumentTextOutlineIcon, angle: 216 },
    { icon: CameraOutlineIcon, angle: 288 },
  ] },
]

// The inner ring passes clear of the lock badge (it reaches ~65px from the centre, ~70 at the top
// of the tile's float), and the two rings' bubbles pass clear of each other.
const W = 300, H = 276, CX = W / 2, CY = H / 2

export function LockArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={CX - 90} top={CY - 70} width={180} height={140} />
      <GroundShadow left={CX - 52} top={CY + 64} width={104} />

      {/* the rings and the apps on them */}
      {RINGS.map(({ radius, duration, reverse, apps }) => {
        const spinRing = loop(reverse ? turnBack : turn, { duration, easing: 'linear' })
        const keepUpright = loop(reverse ? turn : turnBack, { duration, easing: 'linear' })
        return <Box key={radius} sx={{ position: 'absolute', left: CX - radius, top: CY - radius, width: radius * 2, height: radius * 2, borderRadius: '50%', border: '1px dashed', borderColor: c.lineSoft, ...spinRing }}>
          {apps.map(({ icon: Icon, angle }) => {
            const a = (angle * Math.PI) / 180
            const size = radius > 80 ? 30 : 28
            return <Box key={angle} sx={{ position: 'absolute', left: radius + radius * Math.cos(a) - size / 2, top: radius + radius * Math.sin(a) - size / 2, ...keepUpright }}>
              <GlassCard width={size} height={size} radius={size / 2}>
                <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                  <Icon sx={{ fontSize: size * 0.5, color: c.ink, opacity: 0.7 }} />
                </Box>
              </GlassCard>
            </Box>
          })}
        </Box>
      })}

      {/* the wallet, locked */}
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={{ position: 'relative' }}>
            <GlassCard width={84} height={84} radius={24} glint glintDelay={1800}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                <WalletOutlineIcon sx={{ fontSize: 40, color: c.ink }} />
              </Box>
            </GlassCard>
            <Box sx={{ position: 'absolute', right: -8, top: -8, width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}` }}>
              <LockClosedOutlineIcon sx={{ fontSize: 16, color: c.onInk }} />
            </Box>
          </Box>
        </Box>
      </Center>
    </ArtStage>
  )
}
