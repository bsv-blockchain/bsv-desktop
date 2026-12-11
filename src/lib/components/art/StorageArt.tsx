/**
 * Backup storage, with none added yet: this device's glass card is linked by a dashed line
 * to a storage card in the cloud. A data dot travels the link, the sync arrow on the storage
 * card turns once, and a "Synced" chip confirms over the link.
 * Resting frame: both cards and the link, the sync arrow still, the chip showing (the dot
 * has already arrived, so it rests hidden).
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtStage, Bar, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipConfirm, EASE_OUT, floatY, loop, LOOP_MS, SLOW_MS, spin, travel } from './motion'
import { CheckmarkIcon, CloudOutlineIcon, LaptopOutlineIcon, SyncOutlineIcon } from '../icons'

const LINK = 50
const travelAcross = travel(LINK - 8)

export function StorageArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={260} height={176} scale={scale}>
      <SoftGlow left={30} top={40} width={200} height={100} />
      <GroundShadow left={18} top={130} width={78} />
      <GroundShadow left={160} top={142} width={86} />

      {/* the confirmation, over the link */}
      <Box sx={{ position: 'absolute', top: 14, left: 0, right: 0, display: 'flex', justifyContent: 'center', zIndex: 2, ...loop(chipConfirm, { easing: EASE_OUT }) }}>
        <ArtChip word={t('art_synced')} icon={CheckmarkIcon} solid height={22} />
      </Box>

      <Box sx={{ position: 'absolute', inset: 0, pt: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {/* this device */}
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={tilt({ rx: 10, ry: 18, rz: -3 })}>
            <GlassCard width={88} height={64} radius={10} glint glintDelay={2000}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                <LaptopOutlineIcon sx={{ fontSize: 24, color: c.ink }} />
                <Bar width={44} soft />
              </Box>
            </GlassCard>
          </Box>
        </Box>

        {/* the link, and the data travelling it */}
        <Box sx={{ position: 'relative', width: LINK, height: 10, mx: '4px', display: 'flex', alignItems: 'center' }}>
          <Box sx={{ width: '100%', borderTop: `1.5px dashed ${c.line}` }} />
          <Box sx={{ position: 'absolute', left: 0, top: 1, width: 8, height: 8, borderRadius: '50%', bgcolor: c.ink, opacity: 0, ...loop(travelAcross) }} />
        </Box>

        {/* the backup storage, syncing */}
        <Box sx={loop(floatY, { duration: SLOW_MS, delay: 500 })}>
          <Box sx={{ position: 'relative', ...tilt({ rx: 10, ry: -18, rz: 3 }) }}>
            <GlassCard width={92} height={96} radius={12}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', pt: '12px', gap: '8px' }}>
                <CloudOutlineIcon sx={{ fontSize: 26, color: c.ink }} />
                <Bar width={60} height={8} />
                <Bar width={60} height={8} soft />
                <Bar width={60} height={8} soft />
              </Box>
            </GlassCard>
            <Box sx={{ position: 'absolute', right: -10, bottom: -8 }}>
              <GlassCard width={30} height={30} radius={15}>
                <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                  <SyncOutlineIcon sx={{ fontSize: 17, color: c.ink, ...loop(spin, { duration: LOOP_MS }) }} />
                </Box>
              </GlassCard>
            </Box>
          </Box>
        </Box>
      </Box>
    </ArtStage>
  )
}
