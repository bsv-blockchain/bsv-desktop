/**
 * Something didn't load (after BSV Browser's ErrorArt): a glass page whose lines keep trying to
 * write in, a cloud with a slash on a glass disc in front of it, and a "Try again" chip that
 * pops in beside it, pointing at the button under the picture.
 * Resting frame: the page's lines written, the cloud showing, the chip in place.
 */
import { Box } from '@mui/material'
import { keyframes } from '@emotion/react'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { EASE_OUT, LOOP_MS, SLOW_MS, lineWrite, loop, popIn } from './motion'
import { CloudOfflineOutlineIcon, RefreshIcon } from '../icons'

/** the signal flickering out twice, then holding (rests fully shown) */
const flicker = keyframes`
  0%, 56% { opacity: 1; }
  62% { opacity: 0.3; }
  68% { opacity: 1; }
  74% { opacity: 0.3; }
  82%, 100% { opacity: 1; }
`

export function ErrorArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={250} height={168} scale={scale}>
      <SoftGlow left={50} top={22} width={150} height={112} />
      <GroundShadow left={64} top={148} width={122} />
      <Center>
        <Box sx={{ position: 'relative', ...tilt({ rx: 12, ry: -8, rz: -2 }) }}>
          {/* the page that never arrived: its lines keep trying to write in */}
          <GlassCard width={150} height={112}>
            <Box sx={{ p: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Bar width={70} height={8} />
              {[96, 110, 84].map((width, i) => (
                <Box key={i} sx={{ transformOrigin: 'left', ...loop(lineWrite, { duration: SLOW_MS, delay: i * 250 }) }}>
                  <Bar width={width} soft />
                </Box>
              ))}
            </Box>
          </GlassCard>
          {/* the connection that dropped */}
          <Box sx={{ position: 'absolute', right: -26, top: -18 }}>
            <GlassCard width={62} height={62} radius={31}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                <Box sx={{ display: 'grid', placeItems: 'center', ...loop(flicker, { duration: LOOP_MS, easing: 'linear' }) }}>
                  <CloudOfflineOutlineIcon sx={{ fontSize: 28, color: c.ink }} />
                </Box>
              </Box>
            </GlassCard>
          </Box>
          <Box sx={{ position: 'absolute', left: -18, bottom: -12, ...loop(popIn, { duration: LOOP_MS, easing: EASE_OUT }) }}>
            <ArtChip word={t('try_again')} icon={RefreshIcon} solid height={22} />
          </Box>
        </Box>
      </Center>
    </ArtStage>
  )
}
