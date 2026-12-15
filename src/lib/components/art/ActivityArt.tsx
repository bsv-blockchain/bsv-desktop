/**
 * Wallet activity, with nothing yet (BSV Browser's ActivityArt): a glass ledger whose first
 * payment slides in at the top, "Received" with its amount in sats, over the faint shape of
 * payments still to come; a check pops in beside it.
 * Resting frame: the received row in place, the check showing.
 */
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtDot, ArtStage, ArtWord, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { cardArrive, EASE_OUT, floatY, loop, popIn, SLOW_MS } from './motion'
import { ArrowDownIcon, ArrowUpIcon, CheckmarkIcon } from '../icons'

export function ActivityArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  const rows = [
    { word: t('art_paid'), icon: ArrowUpIcon, amount: '−250' },
    { word: t('art_received'), icon: ArrowDownIcon, amount: '+500' },
  ]
  return (
    <ArtStage width={250} height={176} scale={scale}>
      <SoftGlow left={50} top={30} width={150} height={110} />
      <GroundShadow left={58} top={152} width={136} />
      <Center>
        <Box sx={loop(floatY, { duration: SLOW_MS })}>
          <Box sx={tilt({ rx: 16, ry: -12, rz: -3 })}>
            <GlassCard width={168} height={124} glint glintDelay={2600}>
              <Box sx={{ px: '12px', pt: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* the first payment arriving */}
                <Box sx={{ display: 'flex', alignItems: 'center', gap: '8px', ...loop(cardArrive, { easing: EASE_OUT }) }}>
                  <ArtDot icon={ArrowDownIcon} solid />
                  <ArtWord size={11} weight={700} maxWidth={70} sx={{ flex: 1 }}>{t('art_received')}</ArtWord>
                  <ArtWord size={11} weight={700}>+1,000</ArtWord>
                </Box>
                {/* the rows still to come */}
                {rows.map((row, i) => (
                  <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: '8px', opacity: 0.4 - i * 0.14 }}>
                    <ArtDot icon={row.icon} />
                    <ArtWord size={10} soft maxWidth={70} sx={{ flex: 1 }}>{row.word}</ArtWord>
                    <ArtWord size={10} soft>{row.amount}</ArtWord>
                  </Box>
                ))}
              </Box>
              <Box sx={{ position: 'absolute', right: 12, bottom: 8 }}><ArtWord size={8} soft>sats</ArtWord></Box>
            </GlassCard>
          </Box>
        </Box>
        <Box sx={{ position: 'absolute', right: 20, top: 10, ...loop(popIn, { delay: 300 }) }}>
          <GlassCard width={32} height={32} radius={16}>
            <Box sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}><CheckmarkIcon sx={{ fontSize: 16, color: c.ink }} /></Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
