/**
 * A search that found nothing (BSV Browser's NoMatchArt): a glass search field types a word
 * letter by letter, the cursor blinking, then a "0" lands on it over a faint list. It reads as
 * a search at a glance, and differs from "nothing yet" on purpose.
 * Resting frame: the word typed, the 0 showing.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Box } from '@mui/material'

import { useTranslation } from 'react-i18next'
import { type ArtProps, ArtStage, ArtWord, Bar, Center, GlassCard, GroundShadow, SoftGlow, tilt, useArtInk } from './glass'
import { caretBlink, fadeHint, loop, resultLand, SLOW_MS, typeIn } from './motion'
import { SearchIcon } from '../icons'

const FIELD_W = 168
/** room for the typed word before the cursor and the 0 */
const WORD_MAX = 96

export function NoMatchArt({ scale }: ArtProps = {}) {
  const c = useArtInk()
  const { t } = useTranslation()
  const word = t('art_search_word')
  // the typed word's real width (layout width, untouched by the stage's scale and tilt), so the reveal ends on its last letter
  const wordRef = useRef<HTMLSpanElement>(null)
  const [wordWidth, setWordWidth] = useState(0)
  useLayoutEffect(() => { setWordWidth(Math.min(WORD_MAX, Math.ceil(wordRef.current?.offsetWidth ?? 0))) }, [word])
  const typing = useMemo(() => (wordWidth > 0 ? typeIn(wordWidth) : null), [wordWidth])

  return (
    <ArtStage width={250} height={168} scale={scale}>
      <SoftGlow left={45} top={25} width={160} height={110} />
      <GroundShadow left={60} top={146} width={130} />
      <Center>
        <Box sx={{ position: 'relative', width: FIELD_W, height: 110, ...tilt({ rx: 14, ry: -10, rz: -2 }) }}>
          {/* the list underneath, looked through and found wanting */}
          <GlassCard width={148} height={84} sx={{ position: 'absolute', left: 10, top: 26 }}>
            <Box sx={{ p: '14px', pt: '22px', display: 'flex', flexDirection: 'column', gap: '11px' }}>
              {[0, 1, 2].map(i => (
                <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: '8px', opacity: 0.3, ...loop(fadeHint, { duration: SLOW_MS, delay: i * 500 }) }}>
                  <Box sx={{ width: 12, height: 12, borderRadius: '50%', bgcolor: c.line }} />
                  <Bar width={74 - i * 12} />
                </Box>
              ))}
            </Box>
          </GlassCard>

          {/* the search */}
          <GlassCard width={FIELD_W} height={36} radius={18} glint glintDelay={3000}>
            <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', px: '12px', gap: '6px' }}>
              <SearchIcon sx={{ fontSize: 14, color: c.ink, opacity: 0.7 }} />
              <Box sx={{
                overflow: 'hidden', flexShrink: 0,
                ...(typing ? { width: wordWidth, ...loop(typing, { duration: SLOW_MS, easing: `steps(${Math.max(1, word.length)})` }) } : {}),
              }}>
                <ArtWord size={11} maxWidth={WORD_MAX}><Box component="span" ref={wordRef} sx={{ display: 'inline-block' }}>{word}</Box></ArtWord>
              </Box>
              <Box sx={{ width: 1.5, height: 13, borderRadius: '1px', bgcolor: c.ink, ml: '-4px', ...loop(caretBlink, { duration: 900, easing: 'linear' }) }} />
            </Box>
            <Box sx={{
              position: 'absolute', right: 6, top: 6, width: 24, height: 24, borderRadius: '50%',
              display: 'grid', placeItems: 'center', bgcolor: c.ink,
              ...loop(resultLand, { duration: SLOW_MS }),
            }}>
              <ArtWord size={10} weight={700} color={c.onInk}>0</ArtWord>
            </Box>
          </GlassCard>
        </Box>
      </Center>
    </ArtStage>
  )
}
