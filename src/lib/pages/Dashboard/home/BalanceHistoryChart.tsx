/**
 * The balance over the last 30 days, under the figure on Home (as Phantom or Revolut show it):
 * one quiet line, no axes or legend, with how much it changed in words beside a sign.
 *
 * The figures are worked out backwards from today's balance (home/balanceHistory.ts) from the
 * actions Home already loaded plus their times (activity/useActionTimes.ts: one listActions with
 * the time label). No times (a storage that doesn't know the label), not enough data for two
 * days, or a balance that changed on fewer than two days: nothing is shown. Mount it only while the balance is shown: hidden, it reads nothing.
 *
 * Keyboard: the chart takes focus; ← → (Home, End) move a marker day by day and the day's
 * balance is read out. A hidden summary says where the line starts, ends and its low and high.
 */
import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Box, Stack, Typography, alpha, useTheme, type SxProps, type Theme } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { keyframes } from '@emotion/react'
import type { WalletAction } from '@bsv/sdk'
import AmountDisplay from '../../../components/AmountDisplay'
import { useActionTimes } from '../activity/useActionTimes'
import { buildBalanceHistory, chartCoords, smoothPath, worthDrawing } from './balanceHistory'

const WIDTH = 300
const HEIGHT = 64

const drawIn = keyframes`from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; }`
const fadeIn = keyframes`from { opacity: 0; } to { opacity: 1; }`

export default function BalanceHistoryChart({ balance, actions, totalActions, sx }: {
  balance: number | null
  /** the newest actions Home already loaded (useWalletOverview) */
  actions: WalletAction[]
  totalActions: number
  /** for the card's layout */
  sx?: SxProps<Theme>
}) {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const times = useActionTimes(actions)
  // Only a line that moves on two days or more: one step (a first payment) is a flat line and a cliff.
  const history = useMemo(() => { const built = buildBalanceHistory({ balance, actions, times, totalActions }); return worthDrawing(built) ? built : null }, [balance, actions, times, totalActions])
  const [active, setActive] = useState<number | null>(null)
  const ids = useId()
  const gradientId = `balance-area-${ids.replace(/:/g, '')}`
  const summaryId = `${gradientId}-summary`

  const dateFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language || undefined, { day: 'numeric', month: 'short' }), [i18n.language])
  const geometry = useMemo(() => {
    if (!history) return null
    const pts = chartCoords(history, WIDTH, HEIGHT)
    const line = smoothPath(pts)
    const area = `${line}L${pts[pts.length - 1].x},${HEIGHT}L${pts[0].x},${HEIGHT}Z`
    return { pts, line, area }
  }, [history])
  if (!history || !geometry) return null

  const { points, change, full } = history
  const last = points.length - 1
  const since = dateFormat.format(points[0].day)
  // Tint by direction; the sign and the words carry it too (never colour alone).
  const ink = change > 0 ? theme.tokens.success : change < 0 ? theme.tokens.error : theme.palette.text.primary
  const values = points.map(p => p.balance)
  const low = Math.min(...values), high = Math.max(...values)
  const index = active === null ? null : Math.min(active, last)
  const marker = index === null ? null : geometry.pts[index]

  const onKeyDown = (event: KeyboardEvent) => {
    const go = (next: number) => { event.preventDefault(); setActive(Math.max(0, Math.min(last, next))) }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') go((index ?? last + 1) - 1)
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') go((index ?? last - 1) + 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(last)
    else if (event.key === 'Escape' && index !== null) { event.preventDefault(); setActive(null) }
  }
  // The crosshair finds the nearest day: aim at a date, not at a 2 px line.
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const x = ((event.clientX - box.left) / box.width) * WIDTH
    let nearest = 0
    geometry.pts.forEach((pt, i) => { if (Math.abs(pt.x - x) < Math.abs(geometry.pts[nearest].x - x)) nearest = i })
    setActive(nearest)
  }

  return <Box sx={[{ position: 'relative', width: '100%' }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" gap={2} sx={{ mb: 0.75, minHeight: 20, typography: 'body2', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
      <Box component="span">
        {change === 0
          ? (full ? t('chart_no_change_30_days') : t('chart_no_change_since', { date: since }))
          : <Trans i18nKey={full ? 'chart_change_30_days' : 'chart_change_since'} values={{ date: since }}
            components={{ amount: <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}><AmountDisplay showPlus>{change}</AmountDisplay></Box> }} />}
      </Box>
      {/* The day under the marker, read out as it moves. */}
      <Box component="span" aria-live="polite" aria-atomic="true">
        {index !== null && <Trans i18nKey="chart_point" values={{ date: dateFormat.format(points[index].day) }}
          components={{ amount: <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}><AmountDisplay>{points[index].balance}</AmountDisplay></Box> }} />}
      </Box>
    </Stack>
    <Box role="group" tabIndex={0} aria-label={t('chart_label')} aria-describedby={summaryId} aria-roledescription={t('chart_roledescription')}
      onKeyDown={onKeyDown} onPointerMove={onPointerMove} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)}
      sx={{ position: 'relative', height: HEIGHT, borderRadius: 1, cursor: 'crosshair', touchAction: 'pan-y', outline: 'none',
        '&:focus-visible': { outline: '2px solid', outlineColor: theme.tokens.focusRing, outlineOffset: 4 } }}>
      <Box component="svg" aria-hidden="true" focusable="false" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none"
        sx={{ display: 'block', width: '100%', height: '100%', overflow: 'visible',
          '& .balance-line': { strokeDasharray: 1, animation: `${drawIn} 700ms cubic-bezier(0.2, 0, 0, 1) both` },
          '& .balance-area': { animation: `${fadeIn} 500ms 250ms ease-out both` },
          '@media (prefers-reduced-motion: reduce)': { '& .balance-line, & .balance-area': { animation: 'none', strokeDasharray: 'none' } } }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ink} stopOpacity={0.14} />
            <stop offset="100%" stopColor={ink} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path className="balance-area" d={geometry.area} fill={`url(#${gradientId})`} stroke="none" />
        <path className="balance-line" d={geometry.line} pathLength={1} fill="none" stroke={alpha(ink, 0.9)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </Box>
      {/* Crosshair and marker in HTML, so the stretched SVG doesn't squash them. */}
      {marker && <>
        <Box aria-hidden="true" sx={{ position: 'absolute', top: 0, bottom: 0, left: `${(marker.x / WIDTH) * 100}%`, width: '1px', bgcolor: theme.tokens.separator, pointerEvents: 'none' }} />
        <Box aria-hidden="true" sx={{ position: 'absolute', left: `${(marker.x / WIDTH) * 100}%`, top: `${(marker.y / HEIGHT) * 100}%`, width: 10, height: 10, borderRadius: '50%', transform: 'translate(-50%, -50%)',
          bgcolor: ink, boxShadow: `0 0 0 2px ${theme.palette.background.paper}`, pointerEvents: 'none' }} />
      </>}
    </Box>
    <Typography id={summaryId} component="span" sx={visuallyHidden}>
      <Trans i18nKey={full ? 'chart_summary_30_days' : 'chart_summary_since'} values={{ date: since }}
        components={{ from: <AmountDisplay>{points[0].balance}</AmountDisplay>, to: <AmountDisplay>{points[last].balance}</AmountDisplay>, low: <AmountDisplay>{low}</AmountDisplay>, high: <AmountDisplay>{high}</AmountDisplay> }} />
      {' '}{t('chart_keys_hint')}
    </Typography>
  </Box>
}
