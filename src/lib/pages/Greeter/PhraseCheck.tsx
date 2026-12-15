/**
 * "Which word is #7?": three positions, four choices each. A wrong pick says so and can be changed;
 * the step passes once every pick is right.
 *
 * The states are tonal, so the word stays in the text colour on every background (contrast never
 * depends on green or red text): right is a soft green fill with a green rim and a check that pops
 * in, and the row settles (the other choices fade, the number gets its check); wrong is a soft red
 * fill with a red rim, a short head-shake and a cross, with the hint under the row. Under reduced
 * motion the colours and icons still change, without the movement.
 */
import type React from 'react'
import { Box, ButtonBase, Stack, Typography, alpha } from '@mui/material'
import { keyframes } from '@emotion/react'
import { useTranslation } from 'react-i18next'

import { CheckmarkCircleIcon, CheckmarkIcon, CloseIcon } from '../../components/icons'
import type { PhraseQuestion } from './phraseCheckModel'

/** a "no" shake: quick, small, settling */
const shake = keyframes`
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-6px); }
  40% { transform: translateX(5px); }
  60% { transform: translateX(-3px); }
  80% { transform: translateX(2px); }
`
/** the mark arriving: overshoots a little, then sits */
const pop = keyframes`
  0% { transform: scale(0.3); opacity: 0; }
  60% { transform: scale(1.18); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
`
/** the right word: a soft bump */
const settle = keyframes`
  0% { transform: scale(1); }
  40% { transform: scale(1.04); }
  100% { transform: scale(1); }
`
/** the hint under a wrong row */
const hintIn = keyframes`
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: translateY(0); }
`
const still = { '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }

export default function PhraseCheck({ questions, picks, onPick }: { questions: PhraseQuestion[]; picks: Record<number, string>; onPick: (position: number, word: string) => void }) {
  const { t } = useTranslation()
  return <Stack spacing={2.75}>
    {questions.map(question => {
      const picked = picks[question.position]
      const solved = picked === question.answer
      const wrong = !!picked && !solved
      const labelId = `phrase-check-${question.position}`
      const hintId = `phrase-check-${question.position}-hint`
      return <Box key={question.position} role="radiogroup" aria-labelledby={labelId} aria-describedby={wrong ? hintId : undefined}>
        <Stack direction="row" alignItems="center" gap={0.75} sx={{ mb: 1, minHeight: 22 }}>
          <Typography id={labelId} variant="subtitle2">{t('greeter_word_n', { n: question.position })}</Typography>
          {solved && <CheckmarkCircleIcon aria-label={t('greeter_word_correct')} sx={{ fontSize: 18, color: theme => theme.tokens.success, animation: `${pop} 360ms cubic-bezier(0.34, 1.56, 0.64, 1) both`, ...still }} />}
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' }, gap: 1 }}>
          {question.choices.map(word => {
            const selected = picked === word
            const right = selected && solved
            const miss = selected && wrong
            // Once a row is right, its other words step back and can't be picked.
            const spent = solved && !selected
            // A radio group (WAI-ARIA): one Tab stop per row (the picked word, else the first), and
            // the arrow keys, Home and End move to and pick a word.
            const pickable = solved ? [] : question.choices
            const tabStop = picked ? selected : word === question.choices[0]
            const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
              const at = pickable.indexOf(word)
              if (at < 0) return
              const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (at + 1) % pickable.length
                : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (at - 1 + pickable.length) % pickable.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? pickable.length - 1 : -1
              if (next < 0) return
              event.preventDefault()
              const group = (event.currentTarget as HTMLElement).closest('[role="radiogroup"]')
              ;(group?.querySelectorAll<HTMLElement>('[role="radio"]')[question.choices.indexOf(pickable[next])])?.focus()
              onPick(question.position, pickable[next])
            }
            return <ButtonBase key={word} role="radio" aria-checked={selected} disabled={spent} tabIndex={tabStop ? 0 : -1} onKeyDown={onKeyDown} onClick={() => onPick(question.position, word)} lang="en"
              sx={theme => {
                const tone = right ? theme.tokens.success : miss ? theme.tokens.error : null
                return {
                  position: 'relative', minHeight: 44, px: 1.5, gap: 0.75, borderRadius: 2.5, justifyContent: 'center',
                  typography: 'subtitle2', fontFamily: theme.fonts.mono, color: 'text.primary',
                  bgcolor: tone ? alpha(tone, theme.palette.mode === 'dark' ? 0.2 : 0.12) : theme.tokens.fillTertiary,
                  boxShadow: tone ? `inset 0 0 0 1.5px ${alpha(tone, 0.9)}` : 'inset 0 0 0 1.5px transparent',
                  opacity: spent ? 0.4 : 1,
                  transition: 'background-color 160ms ease, box-shadow 160ms ease, opacity 240ms ease',
                  animation: right ? `${settle} 320ms ease-out` : miss ? `${shake} 360ms ease-in-out` : 'none',
                  ...still,
                  '&:hover': { bgcolor: tone ? alpha(tone, theme.palette.mode === 'dark' ? 0.26 : 0.16) : theme.tokens.fillSecondary },
                  '&.Mui-disabled': { color: 'text.primary' },
                  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme.tokens.focusRing, outlineOffset: 2 },
                }
              }}>
              {(right || miss) && <Box component="span" aria-hidden="true" sx={theme => ({ display: 'grid', placeItems: 'center', width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                bgcolor: right ? theme.tokens.success : theme.tokens.error, color: right ? '#0b1f12' : '#fff', animation: `${pop} 320ms cubic-bezier(0.34, 1.56, 0.64, 1) both`, ...still })}>
                {right ? <CheckmarkIcon sx={{ fontSize: 13 }} /> : <CloseIcon sx={{ fontSize: 12 }} />}
              </Box>}
              {word}
            </ButtonBase>
          })}
        </Box>
        {/* The hint for a wrong pick, under its row; read out as it appears. */}
        <Box role="status" sx={{ minHeight: 22, pt: 0.75 }}>
          {wrong && <Typography id={hintId} variant="caption" sx={{ display: 'block', color: theme => theme.tokens.error, fontWeight: 500, animation: `${hintIn} 200ms ease-out both`, ...still }}>
            {t('greeter_word_wrong_hint', { n: question.position })}
          </Typography>}
        </Box>
      </Box>
    })}
  </Stack>
}
