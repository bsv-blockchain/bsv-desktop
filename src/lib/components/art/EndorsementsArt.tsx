/**
 * Trust endorsements, with none yet: a glass card for a person, and the certifiers who vouch
 * for them sliding in beside it one at a time as round badges; once they're all there, a
 * solid "Trusted" chip pops in under the card to confirm it. That's what an endorsement is:
 * certifiers you trust standing behind someone.
 * Resting frame: all three badges beside the card, the Trusted chip showing.
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtChip, ArtStage, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipConfirm, chipIn, EASE_OUT, floatY, loop, SLOW_MS } from './motion'
import { BusinessOutlineIcon, CheckmarkIcon, PersonIcon, RibbonOutlineIcon, ShieldCheckmarkOutlineIcon } from '../icons'

const STAGGER = 400
const BADGES = [ShieldCheckmarkOutlineIcon, BusinessOutlineIcon, RibbonOutlineIcon]

export function EndorsementsArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={46} top={28} width={158} height={112} />
      <GroundShadow left={45} top={152} width={108} />
      <Center sx={{ gap: '16px' }}>
        {/* the person being vouched for */}
        <Box sx={{ position: 'relative', ...loop(floatY, { duration: SLOW_MS }) }}>
          <Box sx={tilt({ rx: 12, ry: 20, rz: -2 })}>
            <GlassCard width={104} height={122} glint glintDelay={2400}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', pt: '18px', gap: '8px' }}>
                <Box sx={{ width: 40, height: 40, borderRadius: '50%', bgcolor: c.lineSoft, display: 'grid', placeItems: 'center', mb: '4px' }}>
                  <PersonIcon sx={{ fontSize: 24, color: c.ink }} />
                </Box>
                <Bar width={62} />
                <Bar width={42} soft />
              </Box>
            </GlassCard>
          </Box>
          {/* confirmed: trusted */}
          <Box sx={{ position: 'absolute', left: -20, right: -20, bottom: -11, display: 'flex', justifyContent: 'center' }}>
            <Box sx={loop(chipConfirm, { delay: 0, easing: EASE_OUT })}>
              <ArtChip solid icon={CheckmarkIcon} word={t('art_trusted')} height={24} />
            </Box>
          </Box>
        </Box>

        {/* the certifiers vouching for them */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {BADGES.map((Icon, i) => (
            <Box key={i} sx={loop(chipIn, { delay: i * STAGGER, easing: EASE_OUT })}>
              <GlassCard width={36} height={36} radius={18}>
                <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
                  <Icon sx={{ fontSize: 17, color: c.ink }} />
                </Box>
              </GlassCard>
            </Box>
          ))}
        </Box>
      </Center>
    </ArtStage>
  )
}
