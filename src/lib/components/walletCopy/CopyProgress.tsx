/**
 * How far a copy has got: "1,240 of 20,000 records · About 2 min left", with a bar that fills
 * when the total is known (the sender's storage counted it) and moves on its own when it isn't.
 * The time left is guessed from the pace so far, once there's enough to go on.
 */
import { useEffect, useRef, useState } from 'react'
import { LinearProgress, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

/** the fraction done and the seconds left, or undefined while they can't be told yet */
export function progressOf (records: number, total: number | undefined, startedAt: number, now = Date.now()): { fraction?: number, secondsLeft?: number } {
  if (!total || total <= 0) return {}
  const fraction = Math.min(1, records / total)
  const elapsed = (now - startedAt) / 1000
  if (fraction < 0.03 || elapsed < 3) return { fraction }
  return { fraction, secondsLeft: Math.max(0, Math.round(elapsed / fraction - elapsed)) }
}

export default function CopyProgress ({ records, total, width = 240 }: { records: number, total?: number, width?: number }) {
  const { t, i18n } = useTranslation()
  const started = useRef(Date.now())
  // the estimate settles: it updates every few seconds rather than with every page
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 3000); return () => clearInterval(id) }, [])
  const { fraction, secondsLeft } = progressOf(records, total, started.current, now)
  const n = (x: number) => x.toLocaleString(i18n.language)
  const counted = total ? t('copy_records_of', { done: n(Math.min(records, total)), total: n(total) }) : records ? t('copy_records_so_far', { done: n(records) }) : ''
  const left = secondsLeft === undefined ? '' : secondsLeft < 60 ? t('copy_time_left_less') : t('copy_time_left_min', { n: Math.ceil(secondsLeft / 60) })
  return (
    <Stack alignItems="center" gap={1}>
      <LinearProgress variant={fraction === undefined ? 'indeterminate' : 'determinate'} value={fraction === undefined ? undefined : Math.round(fraction * 100)}
        sx={{ width, borderRadius: 2 }} aria-label={counted || t('a11y_working')} />
      {(counted || left) && <Typography variant="body2" color="text.secondary" aria-live="polite" sx={{ fontVariantNumeric: 'tabular-nums' }}>{[counted, left].filter(Boolean).join(' · ')}</Typography>}
    </Stack>
  )
}
