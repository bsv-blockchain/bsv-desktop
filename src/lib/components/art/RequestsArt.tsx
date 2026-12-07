/**
 * Payment requests, with none yet: a request card slides in from someone, "Pay 500 sats", over
 * the faint shape of a second one, and a check pops in beside it once it is answered.
 * Resting frame: the request card in place, the check showing.
 *
 * `disconnected` (no message box): the request's place is an empty dashed card with the
 * person faint inside it, and a plug drifts beside it, ready to be connected.
 * Resting frame: the dashed card and the plug.
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtDot, ArtStage, ArtWord, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { cardArrive, EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { CheckmarkIcon, PersonIcon, PowerOutlineIcon } from '../icons'

export function RequestsArt({ scale, disconnected = false }: ArtProps & { disconnected?: boolean } = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={250} height={172} scale={scale}>
      <SoftGlow left={50} top={30} width={150} height={108} />
      <GroundShadow left={58} top={146} width={136} />
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={{ position: 'relative', ...tilt({ rx: 16, ry: 12, rz: 3 }) }}>
            {/* the faint shape of another request behind */}
            <Box sx={{ position: 'absolute', left: 10, top: -12, opacity: 0.5 }}>
              <GlassCard width={148} height={96} radius={14} />
            </Box>
            {disconnected ? (
              /* where a request would be, empty */
              <Box sx={{
                position: 'relative', width: 168, height: 100, borderRadius: '14px', border: `1.5px dashed ${c.line}`,
                bgcolor: c.glassFill, p: '14px', display: 'flex', alignItems: 'center', gap: '10px',
              }}>
                <Box sx={{ opacity: 0.5 }}><ArtDot icon={PersonIcon} size={26} /></Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                  <Bar width={64} soft />
                  <Bar width={40} soft />
                </Box>
              </Box>
            ) : (
              /* the request, arriving */
              <Box sx={loop(cardArrive, { easing: EASE_OUT })}>
                <GlassCard width={168} height={100} glint glintDelay={2600}>
                  <Box sx={{ p: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <ArtDot icon={PersonIcon} size={24} />
                      <Bar width={62} height={5} soft />
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: '5px' }}>
                      <ArtWord size={15} weight={700} maxWidth={60}>{t('art_pay')}</ArtWord>
                      <ArtWord size={15} weight={700}>500</ArtWord>
                      <ArtWord size={9} soft>sats</ArtWord>
                    </Box>
                    <Bar width={90} height={5} soft />
                  </Box>
                </GlassCard>
              </Box>
            )}
          </Box>
        </Box>
        {disconnected ? (
          /* the plug, waiting to be connected */
          <Box sx={{ position: 'absolute', right: 22, top: 14, ...loop(floatY, { duration: SLOW_MS, delay: 800 }) }}>
            <GlassCard width={34} height={34} radius={17}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><PowerOutlineIcon sx={{ fontSize: 18, color: c.ink }} /></Box>
            </GlassCard>
          </Box>
        ) : (
          /* answered */
          <Box sx={{ position: 'absolute', right: 20, top: 12, ...loop(popIn, { delay: 300 }) }}>
            <GlassCard width={32} height={32} radius={16}>
              <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><CheckmarkIcon sx={{ fontSize: 16, color: c.ink }} /></Box>
            </GlassCard>
          </Box>
        )}
      </Center>
    </ArtStage>
  )
}
