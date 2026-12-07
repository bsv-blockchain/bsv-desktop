/**
 * Wallet diagnosis, with nothing wrong: a glass wallet card wearing a shield with a check.
 * A scan line sweeps down over its rows and, once it has passed, a "Healthy" chip lands.
 * Resting frame: the card and its shield, no scan line, the chip showing.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtDot, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipConfirm, EASE_IN_OUT, EASE_OUT, floatY, loop, SLOW_MS } from './motion'
import { CheckmarkIcon, ShieldCheckmarkOutlineIcon, WalletOutlineIcon } from '../icons'

const CARD_W = 156
const CARD_H = 112

/** a scan line sweeping down the card once, then gone until the next beat (rests hidden) */
const scanDown = keyframes`
  0% { opacity: 0; transform: translateY(0); }
  6% { opacity: 1; transform: translateY(0); }
  44% { opacity: 1; transform: translateY(${CARD_H - 18}px); }
  52%, 100% { opacity: 0; transform: translateY(${CARD_H - 18}px); }
`

export function HealthyArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={50} top={30} width={150} height={110} />
      <GroundShadow left={58} top={150} width={136} />
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={{ position: 'relative', ...tilt({ rx: 14, ry: -10, rz: -2 }) }}>
            <GlassCard width={CARD_W} height={CARD_H} glint glintDelay={3000}>
              <Box sx={{ px: '12px', pt: '14px', display: 'flex', flexDirection: 'column', gap: '11px' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ArtDot icon={WalletOutlineIcon} solid />
                  <Bar width={64} height={7} />
                </Box>
                {[84, 70, 92].map((w, i) => (
                  <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: '8px', pl: '4px' }}>
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: c.line }} />
                    <Bar width={w} soft />
                  </Box>
                ))}
              </Box>
              {/* the scan line, clipped to the glass */}
              <Box sx={{ position: 'absolute', inset: 0, borderRadius: '14px', overflow: 'hidden' }}>
                <Box sx={{ position: 'absolute', left: 0, right: 0, top: 0, height: 18, opacity: 0, ...loop(scanDown, { easing: EASE_IN_OUT }) }}>
                  <Box sx={{ height: 16, background: `linear-gradient(180deg, rgba(${c.glow},0) 0%, rgba(${c.glow},0.10) 100%)` }} />
                  <Box sx={{ mx: '8px', height: 2, borderRadius: 1, bgcolor: c.ink, opacity: 0.45 }} />
                </Box>
              </Box>
            </GlassCard>
            {/* the shield */}
            <Box sx={{ position: 'absolute', right: -14, top: -14 }}>
              <GlassCard width={40} height={40} radius={20}>
                <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                  <ShieldCheckmarkOutlineIcon sx={{ fontSize: 22, color: c.ink }} />
                </Box>
              </GlassCard>
            </Box>
          </Box>
        </Box>
        <Box sx={{ position: 'absolute', right: 26, bottom: 18, ...loop(chipConfirm, { easing: EASE_OUT }) }}>
          <ArtChip word={t('art_healthy')} icon={CheckmarkIcon} solid height={22} />
        </Box>
      </Center>
    </ArtStage>
  )
}
