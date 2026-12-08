/**
 * Baskets, none yet: the places in your wallet where an app keeps its own things. A glass basket
 * sits under a small app tile, joined to it by a dashed line; three little things the app keeps
 * (a picture, a note, a token) drop into the basket one after another and settle behind its front
 * lip, then fade so the loop can start again. A solid lock badge on the basket's corner says it's
 * kept for that app.
 *
 * Resting frame (reduced motion): the three things sitting in the basket.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, useArtInk } from './glass'
import { dropIn, floatY, loop, LOOP_MS, SLOW_MS } from './motion'
import { AppsOutlineIcon, CubeOutlineIcon, DocumentTextOutlineIcon, ImageOutlineIcon, LockClosedOutlineIcon } from '../icons'

const W = 260, H = 196
const BASKET_W = 140, BASKET_H = 74
/** the basket's top-left corner */
const BX = (W - BASKET_W) / 2, BY = 92

const ITEMS = [
  { icon: ImageOutlineIcon, x: 18, delay: 0 },
  { icon: DocumentTextOutlineIcon, x: 54, delay: 320 },
  { icon: CubeOutlineIcon, x: 90, delay: 640 },
]

export function BasketsArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={W} height={H} scale={scale}>
      <SoftGlow left={BX - 10} top={BY - 50} width={BASKET_W + 20} height={130} />
      <GroundShadow left={BX + 10} top={BY + BASKET_H - 6} width={BASKET_W - 20} />

      {/* the app, above, and the line to its basket */}
      <Box sx={{ position: 'absolute', left: W / 2 - 18, top: 8, ...loop(floatY, { duration: SLOW_MS, delay: 400 }) }}>
        <GlassCard width={36} height={36} radius={11}>
          <Center><AppsOutlineIcon sx={{ fontSize: 18, color: c.ink, opacity: 0.75 }} /></Center>
        </GlassCard>
      </Box>
      <Box sx={{ position: 'absolute', left: W / 2, top: 48, height: 30, borderLeft: `1.5px dashed ${c.line}` }} />

      <Box sx={{ position: 'absolute', left: BX, top: BY, width: BASKET_W, height: BASKET_H, ...loop(floatY, { duration: SLOW_MS }) }}>
        {/* the basket's back wall */}
        <Box sx={{ position: 'absolute', inset: 0 }}>
          <GlassCard width={BASKET_W} height={BASKET_H} radius={16} />
        </Box>

        {/* the things it keeps, dropping in one after another */}
        {ITEMS.map(({ icon: Icon, x, delay }) => (
          <Box key={x} sx={{ position: 'absolute', left: x, top: 6, ...loop(dropIn, { duration: LOOP_MS, delay }) }}>
            <GlassCard width={32} height={38} radius={8} sx={{ bgcolor: c.glassOpaque }}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
                <Icon sx={{ fontSize: 15, color: c.ink, opacity: 0.8 }} />
                <Bar width={16} height={3} soft />
              </Box>
            </GlassCard>
          </Box>
        ))}

        {/* the front lip, over the things inside */}
        <Box sx={{ position: 'absolute', left: -4, right: -4, bottom: -2, height: 40, zIndex: 1 }}>
          <GlassCard width={BASKET_W + 8} height={40} radius={14} glint glintDelay={1600} sx={{ bgcolor: c.glassOpaque }}>
            <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <Bar width={34} height={5} />
              <Bar width={22} height={5} soft />
            </Box>
          </GlassCard>
        </Box>

        {/* kept for that app */}
        <Box sx={{ position: 'absolute', right: -10, top: -10, zIndex: 2, width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: c.ink, boxShadow: `0 6px 14px -4px ${c.shadow}` }}>
          <LockClosedOutlineIcon sx={{ fontSize: 13, color: c.onInk }} />
        </Box>
      </Box>
    </ArtStage>
  )
}
