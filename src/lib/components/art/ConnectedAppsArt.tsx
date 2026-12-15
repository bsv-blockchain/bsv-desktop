/**
 * Connected apps, with none yet (after BSV Browser's ConnectionsArt): a browser window shows a
 * site with a "Connect" button; a tap lands on it, a dot travels the dashed link to the BSV
 * Desktop wallet card beside it, and a "Connected" chip confirms over the link.
 * Resting frame: the site and the wallet joined by the link, the chip showing.
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtStage, ArtWord, Bar, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipConfirm, floatY, loop, SLOW_MS, tap, travel } from './motion'
import { CheckmarkIcon, GlobeOutlineIcon, WalletOutlineIcon } from '../icons'

const LINK = 40
const travelAcross = travel(LINK - 8)

export function ConnectedAppsArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()

  return (
    <ArtStage width={260} height={176} scale={scale}>
      <SoftGlow left={30} top={40} width={200} height={100} />
      <GroundShadow left={12} top={150} width={116} />
      <GroundShadow left={178} top={150} width={80} />

      {/* the confirmation, over the link */}
      <Box sx={{ position: 'absolute', top: 14, left: 0, right: 0, display: 'flex', justifyContent: 'center', zIndex: 2, ...loop(chipConfirm, { delay: 400 }) }}>
        <ArtChip word={t('art_connected')} icon={CheckmarkIcon} solid height={22} />
      </Box>

      <Box sx={{ position: 'absolute', inset: 0, pt: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {/* the site, in a browser window */}
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={tilt({ rx: 10, ry: 18, rz: -3 })}>
            <GlassCard width={124} height={92} radius={10} glint glintDelay={2000}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: '3px', px: '8px', pt: '7px' }}>
                {[0, 1, 2].map(i => <Box key={i} sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: c.line }} />)}
              </Box>
              {/* the site's address pill */}
              <Box sx={{ mx: '8px', mt: '6px', height: 16, borderRadius: '8px', bgcolor: c.lineSoft, display: 'flex', alignItems: 'center', gap: '4px', px: '6px' }}>
                <GlobeOutlineIcon sx={{ fontSize: 10, color: c.ink, opacity: 0.6 }} />
                <Bar width={50} height={4} />
              </Box>
              <Box sx={{ px: '10px', pt: '9px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <Bar width={78} height={5} soft />
                <Box sx={{ position: 'relative', alignSelf: 'flex-start', height: 18, px: '9px', borderRadius: '9px', bgcolor: c.ink, display: 'flex', alignItems: 'center' }}>
                  <ArtWord size={8} weight={700} maxWidth={70} color={c.onInk}>{t('art_connect')}</ArtWord>
                  {/* the fingertip (hidden at rest) */}
                  <Box sx={{ position: 'absolute', left: '50%', top: '50%', width: 26, height: 26, ml: '-13px', mt: '-13px', borderRadius: '50%', border: `1.5px solid ${c.ink}`, opacity: 0, ...loop(tap) }} />
                </Box>
              </Box>
            </GlassCard>
          </Box>
        </Box>

        {/* the link between them */}
        <Box sx={{ position: 'relative', width: LINK, height: 10, mx: '6px', display: 'flex', alignItems: 'center' }}>
          <Box sx={{ width: '100%', height: 0, borderTop: `1.5px dashed ${c.line}` }} />
          <Box sx={{ position: 'absolute', left: 0, top: 1, width: 8, height: 8, borderRadius: '50%', bgcolor: c.ink, ...loop(travelAcross, { delay: 1200 }) }} />
        </Box>

        {/* the wallet: BSV Desktop */}
        <Box sx={loop(floatY, { duration: SLOW_MS, delay: 500 })}>
          <Box sx={tilt({ rx: 10, ry: -18, rz: 3 })}>
            <GlassCard width={72} height={84} radius={14}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '7px' }}>
                <Box sx={{ width: 32, height: 32, borderRadius: '10px', bgcolor: c.ink, display: 'grid', placeItems: 'center' }}>
                  <WalletOutlineIcon sx={{ fontSize: 18, color: c.onInk }} />
                </Box>
                <ArtWord size={9} weight={700} maxWidth={60}>{t('art_wallet')}</ArtWord>
              </Box>
            </GlassCard>
          </Box>
        </Box>
      </Box>
    </ArtStage>
  )
}
