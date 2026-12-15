/**
 * App access, with none granted (after BSV Browser's SitePermissionsArt): an app card, and the
 * kinds of access an app can ask for (Spend, Identity, Data) sliding in beside it one at a
 * time, each switch flipping from "Ask" to "Allow". That flip is what these lists record, and
 * what you can take back later.
 * Resting frame: all three chips in place, every switch on, reading "Allow".
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtStage, ArtWord, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { chipIn, EASE_OUT, floatY, knobOn, labelAfter, labelBefore, loop, SLOW_MS } from './motion'
import { ArchiveOutlineIcon, CashOutlineIcon, GridOutlineIcon, IdCardOutlineIcon } from '../icons'

const STAGGER = 380

export function PermissionsArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  const asks = [
    { icon: CashOutlineIcon, word: t('art_spend') },
    { icon: IdCardOutlineIcon, word: t('art_identity') },
    { icon: ArchiveOutlineIcon, word: t('art_data') },
  ]
  return (
    <ArtStage width={256} height={176} scale={scale}>
      <SoftGlow left={36} top={30} width={184} height={110} />
      <GroundShadow left={4} top={148} width={86} />
      <Center sx={{ gap: '12px' }}>
        {/* the app asking */}
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={tilt({ rx: 10, ry: 22, rz: -3 })}>
            <GlassCard width={76} height={108} glint glintDelay={2400}>
              <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                <Box sx={{ width: 38, height: 38, borderRadius: '50%', bgcolor: c.lineSoft, display: 'grid', placeItems: 'center', mb: '4px' }}>
                  <GridOutlineIcon sx={{ fontSize: 20, color: c.ink }} />
                </Box>
                <Bar width={48} />
                <Bar width={32} soft />
              </Box>
            </GlassCard>
          </Box>
        </Box>

        {/* what it asks for */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {asks.map(({ icon: Icon, word }, i) => (
            <Box key={i} sx={loop(chipIn, { delay: i * STAGGER, easing: EASE_OUT })}>
              <GlassCard width={150} height={32} radius={16}>
                <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', gap: '6px', px: '10px' }}>
                  <Icon sx={{ fontSize: 13, color: c.ink, flexShrink: 0 }} />
                  <ArtWord size={10} maxWidth={58} sx={{ flexShrink: 1 }}>{word}</ArtWord>
                  {/* the decision, read from the switch: Ask → Allow (rests on Allow) */}
                  <Box sx={{ position: 'relative', ml: 'auto', width: 34, height: 12, flexShrink: 0 }}>
                    <Box sx={{ position: 'absolute', right: 0, top: 0, opacity: 0, ...loop(labelBefore, { delay: i * STAGGER }) }}>
                      <ArtWord size={8} soft maxWidth={34}>{t('art_ask')}</ArtWord>
                    </Box>
                    <Box sx={{ position: 'absolute', right: 0, top: 0, ...loop(labelAfter, { delay: i * STAGGER }) }}>
                      <ArtWord size={8} weight={700} maxWidth={34}>{t('art_allow')}</ArtWord>
                    </Box>
                  </Box>
                  <Box sx={{ width: 22, height: 12, borderRadius: '6px', p: '1px', bgcolor: c.line, display: 'flex', justifyContent: 'flex-end', flexShrink: 0 }}>
                    <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.ink, ...loop(knobOn, { delay: i * STAGGER }) }} />
                  </Box>
                </Box>
              </GlassCard>
            </Box>
          ))}
        </Box>
      </Center>
    </ArtStage>
  )
}
