/**
 * The app directory, with nothing listed yet: a glass directory whose app tiles arrive one by
 * one into their grid, then the first one is picked out and an "Open" chip pops in beside it.
 * Resting frame: the full grid of tiles, the first one solid, the chip showing.
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipConfirm, EASE_OUT, floatY, loop, SLOW_MS, stackArrive } from './motion'
import { BagOutlineIcon, ChatbubbleOutlineIcon, DocumentTextOutlineIcon, GameControllerOutlineIcon, ImageOutlineIcon, MusicalNotesOutlineIcon, OpenOutlineIcon } from '../icons'

const TILES = [BagOutlineIcon, GameControllerOutlineIcon, ChatbubbleOutlineIcon, MusicalNotesOutlineIcon, ImageOutlineIcon, DocumentTextOutlineIcon]

export function AppsArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={50} top={28} width={150} height={116} />
      <GroundShadow left={58} top={152} width={136} />
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={tilt({ rx: 16, ry: 12, rz: 3 })}>
            <GlassCard width={164} height={124} glint glintDelay={2600}>
              <Box sx={{ px: '14px', pt: '12px' }}>
                <Bar width={54} height={5} soft />
                {/* the tiles, arriving in turn */}
                <Box sx={{ mt: '10px', display: 'grid', gridTemplateColumns: 'repeat(3, 36px)', gap: '10px 12px' }}>
                  {TILES.map((Icon, i) => (
                    <Box key={i} sx={{
                      width: 36, height: 36, borderRadius: '10px', display: 'grid', placeItems: 'center',
                      bgcolor: i === 0 ? c.ink : c.lineSoft,
                      ...loop(stackArrive, { delay: i * 160, easing: EASE_OUT }),
                    }}>
                      <Icon sx={{ fontSize: 17, color: i === 0 ? c.onInk : c.ink, opacity: i === 0 ? 1 : 0.5 }} />
                    </Box>
                  ))}
                </Box>
              </Box>
            </GlassCard>
          </Box>
        </Box>
        {/* the first app, picked out */}
        <Box sx={{ position: 'absolute', left: 22, top: 26, zIndex: 2, ...loop(chipConfirm) }}>
          <ArtChip word={t('art_open')} icon={OpenOutlineIcon} solid height={22} />
        </Box>
      </Center>
    </ArtStage>
  )
}
