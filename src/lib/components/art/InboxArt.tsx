/**
 * Payments that arrived while you were away, with none yet: a payment drops into a glass inbox
 * tray and settles there, then its amount pops in beside it.
 * Resting frame: the payment tucked into the tray, the amount chip showing.
 *
 * `disconnected` (no message box): the tray waits with an empty dashed slot where payments
 * would land, a plug drifting beside it, ready to be connected.
 * Resting frame: the tray, the empty slot and the plug.
 */
import { Box } from '@mui/material'

import { type ArtProps, ArtChip, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { dropIn, EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { ArrowDownIcon, FileTrayOutlineIcon, PowerOutlineIcon } from '../icons'

export function InboxArt({ scale, disconnected = false }: ArtProps & { disconnected?: boolean } = {}) {
  const c = useArtInk()
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={112} />
      <GroundShadow left={52} top={146} width={146} />
      <Center>
        <Box sx={{ position: 'relative', width: 170, height: 124, ...tilt({ rx: 14, ry: -10, rz: -2 }) }}>
          {disconnected ? (
            /* the slot where payments would land, empty */
            <Box sx={{ position: 'absolute', left: 37, top: 10, width: 96, height: 60, borderRadius: '12px', border: `1.5px dashed ${c.line}` }} />
          ) : (
            /* the payment, dropping in */
            <Box sx={{ position: 'absolute', left: 37, top: 6, ...loop(dropIn, { easing: EASE_OUT }) }}>
              <GlassCard width={96} height={62} radius={12}>
                <Box sx={{ p: '10px', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <ArtDot icon={ArrowDownIcon} solid size={20} />
                  <Box sx={{ pt: '3px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <Bar width={44} height={5} />
                    <Bar width={30} height={5} soft />
                  </Box>
                </Box>
              </GlassCard>
            </Box>
          )}
          {/* the tray, in front */}
          <Box sx={{ position: 'absolute', left: 7, top: 52 }}>
            <GlassCard width={156} height={64} radius={16} glint glintDelay={2600}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                <FileTrayOutlineIcon sx={{ fontSize: 22, color: c.ink, opacity: 0.7 }} />
                <Bar width={58} height={4} soft />
              </Box>
            </GlassCard>
          </Box>
        </Box>
        {disconnected ? (
          /* the plug, waiting to be connected */
          <Box sx={{ position: 'absolute', right: 22, top: 18, ...loop(floatY, { duration: SLOW_MS }) }}>
            <GlassCard width={34} height={34} radius={17}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><PowerOutlineIcon sx={{ fontSize: 18, color: c.ink }} /></Box>
            </GlassCard>
          </Box>
        ) : (
          /* the amount, once it has landed */
          <Box sx={{ position: 'absolute', right: 14, top: 16, ...loop(popIn, { delay: 300 }) }}>
            <ArtChip word="+500" icon={ArrowDownIcon} solid height={22} />
          </Box>
        )}
      </Center>
    </ArtStage>
  )
}
