/**
 * The shapes the screens before the wallet opens are built from, so moving between them feels like
 * one surface changing:
 *
 * - `TwoColumn` for the screens where you decide (Welcome, Restore, Opening): the doing on the
 *   left, first in reading order; on the right a tonal `ExplainerPanel` with a picture and short
 *   captions, which changes with what's on the left. One column when narrow, the picture on top.
 * - A single focused card (in Greeter itself) for the steps that need all your attention (saving
 *   and checking the recovery phrase).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { keyframes } from '@emotion/react'
import { visuallyHidden } from '@mui/utils'
import { Box, Stack, Typography } from '@mui/material'

export function TwoColumn({ main, aside, wideMain = false, balanced = false, asideTop }: {
  main: ReactNode
  aside: ReactNode
  /** the doing side gets the room (7/5) and the explainer follows it in one column: for steps with a lot to work with, like backing up */
  wideMain?: boolean
  /**
   * As the unlock screen: the two sides at set widths, centred as a pair with a set gap, so the
   * form never gets squeezed on a wide window or left hugging one edge. One column when narrow.
   */
  balanced?: boolean
  /** balanced: top-align the pair, the aside this far down (spacing units), flush with the main side's title */
  asideTop?: number
}) {
  if (balanced) return <Box sx={{ width: '100%', maxWidth: { xs: 480, md: 1040 }, mx: 'auto', display: 'grid', alignItems: asideTop !== undefined ? 'start' : 'center',
    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 5fr) minmax(0, 6fr)' },
    columnGap: { md: 6, lg: 10 }, rowGap: { xs: 4, sm: 5 } }}>
    <Box sx={{ minWidth: 0 }}>{main}</Box>
    <Box sx={{ order: { xs: -1, md: 0 }, minWidth: 0, mt: asideTop !== undefined ? { md: asideTop } : 0 }}>{aside}</Box>
  </Box>
  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: wideMain ? '7fr 5fr' : '5fr 7fr' }, gap: { xs: 4, md: wideMain ? 5 : 6 }, alignItems: wideMain ? 'start' : 'center' }}>
    <Box sx={{ minWidth: 0 }}>{main}</Box>
    <Box sx={{ order: { xs: wideMain ? 0 : -1, md: 0 }, minWidth: 0, ...(wideMain && { position: { md: 'sticky' }, top: { md: 24 } }) }}>{aside}</Box>
  </Box>
}

export interface ExplainerItem { icon: ReactNode; title: string; text: string; /** tints the icon: a benefit or a drawback */ tone?: 'good' | 'watch' }

/**
 * The right-hand column: a picture over a few captions. `heading` optionally names the list (e.g.
 * "What comes back"); `groups` gives several lists, each with its own heading. `columns` lays one
 * list across (the welcome's three reasons) rather than down.
 */
export function ExplainerPanel({ art, groups, columns = false, inline = false, live = false, bare = false, listOnWide = false }: {
  art?: ReactNode
  groups: { heading?: string; items: ExplainerItem[] }[]
  columns?: boolean
  /** each item on one centred line, no icon: the title, then its text in the secondary colour */
  inline?: boolean
  /** no surrounding card: the picture and its lines stand on the page, the lines centred under it */
  bare?: boolean
  /** show the lines only in two-column layout; a single column keeps just the picture */
  listOnWide?: boolean
  /** announce changes (the panel follows a tab on the left) */
  live?: boolean
}) {
  // A picture alone (the unlock screen): no list, so no room kept for one; it centres on its own.
  const hasItems = groups.some(group => group.items.length > 0)
  return <Box component="aside" aria-live={live ? 'polite' : undefined} sx={bare ? undefined : { borderRadius: 5, bgcolor: theme => theme.tokens.fillTertiary, backdropFilter: 'blur(12px)', px: { xs: 2, sm: 3 }, pt: art ? 3 : 2.5, pb: 2.5 }}>
    {art && <Box sx={{ display: 'flex', justifyContent: 'center', overflow: 'hidden', mb: hasItems ? (bare ? 3 : 2.5) : 0, // Never wider than its column (a wider picture was cut off at the left).
      zoom: bare ? { xs: 0.8, sm: 1.05, lg: 1.2 } : { xs: 0.8, sm: 1, lg: 1.2 }, // One column in a short window: the picture goes, so the words and buttons fit.
      '@media (max-height: 839px) and (max-width: 899px)': { display: 'none' } }}>{art}</Box>}
    {hasItems && <Stack spacing={2.5} sx={{ ...(bare ? { mx: 'auto', width: 'fit-content', maxWidth: '100%' } : {}), ...(listOnWide ? { display: { xs: 'none', md: 'flex' } } : {}) }}>
      {groups.map((group, index) => <Box key={group.heading || index}>
        {group.heading && <Typography variant="overline" component="h2" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.6 }}>{group.heading}</Typography>}
        {inline ? <RotatingLines items={group.items} /> : <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: columns ? { xs: '1fr', sm: 'repeat(3, 1fr)' } : '1fr', gap: columns ? 2 : 1.5 }}>
          {group.items.map(item => <Stack component="li" key={item.title} direction="row" alignItems="flex-start" gap={1.25} sx={{ minWidth: 0 }}>
            {/* Just the icon in its colour, as tall as the title and its line together. */}
            <Box aria-hidden sx={{ width: 30, flexShrink: 0, display: 'flex', justifyContent: 'center', pt: '2px', '& svg': { fontSize: 28 },
              color: theme => item.tone === 'good' ? theme.tokens.success : item.tone === 'watch' ? theme.tokens.warning : theme.palette.text.primary }}>{item.icon}</Box>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle2" sx={{ lineHeight: 1.3, textWrap: 'balance' }}>{item.title}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textWrap: 'pretty' }}>{item.text}</Typography>
            </Box>
          </Stack>)}
        </Box>}
      </Box>)}
    </Stack>}
  </Box>
}

/** Live steps while something works: done (check), now (spinner-like pulse), to come (dim). */
export function ProgressSteps({ steps, current, label }: { steps: string[]; current: number; label: string }) {
  return <Box component="ol" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
    {steps.map((step, index) => {
      const done = index < current
      const now = index === current
      return <Stack component="li" key={step} direction="row" alignItems="center" gap={1.5} aria-current={now ? 'step' : undefined}
        sx={{ color: done || now ? 'text.primary' : 'text.secondary', transition: 'color 240ms ease' }}>
        <Box aria-hidden sx={{ width: 20, height: 20, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', position: 'relative',
          bgcolor: done ? 'text.primary' : 'transparent', border: done ? 'none' : '1.5px solid', borderColor: now ? 'text.primary' : 'divider',
          ...(now && { '&::after': { content: '""', position: 'absolute', inset: -5, borderRadius: '50%', border: '1.5px solid', borderColor: 'text.primary', opacity: 0, animation: 'greeterStepPing 1.6s ease-out infinite' } }),
          '@keyframes greeterStepPing': { '0%': { transform: 'scale(0.7)', opacity: 0.5 }, '100%': { transform: 'scale(1.25)', opacity: 0 } },
          '@media (prefers-reduced-motion: reduce)': { '&::after': { animation: 'none' } } }}>
          {done && <Box component="svg" viewBox="0 0 16 16" sx={{ width: 12, height: 12, color: 'background.default' }}><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></Box>}
        </Box>
        <Typography variant="body2" sx={{ fontWeight: now ? 600 : 400 }}>{step}{done && <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>, done</Box>}</Typography>
      </Stack>
    })}
  </Box>
}

const lineIn = keyframes`
  from { opacity: 0; transform: translateY(8px); filter: blur(2px); }
  to { opacity: 1; transform: translateY(0); filter: blur(0); }
`
const ROTATE_MS = 4200

/**
 * One line at a time: each shows for a few seconds, then the next lifts in, round and round. The
 * full list is there for screen readers (the moving line is hidden from them), and with reduced
 * motion every line shows, stacked.
 */
function RotatingLines({ items }: { items: ExplainerItem[] }) {
  const [index, setIndex] = useState(0)
  const [still, setStill] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const changed = () => setStill(!!query?.matches)
    query?.addEventListener?.('change', changed)
    return () => query?.removeEventListener?.('change', changed)
  }, [])
  useEffect(() => {
    if (still || items.length < 2) return
    const timer = window.setInterval(() => setIndex(current => (current + 1) % items.length), ROTATE_MS)
    return () => window.clearInterval(timer)
  }, [still, items.length])

  const line = (item: ExplainerItem) => <Typography variant="body2" noWrap component="span" sx={{ display: 'block' }}>
    <Box component="span" sx={{ fontWeight: 600 }}>{item.title}</Box><Box component="span" sx={{ color: 'text.secondary' }}>, {item.text}</Box>
  </Typography>

  if (still) return <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1, textAlign: 'center' }}>
    {items.map(item => <Box component="li" key={item.title}>{line(item)}</Box>)}
  </Box>
  const item = items[index % items.length]
  return <Box sx={{ textAlign: 'center' }}>
    <Box component="ul" sx={visuallyHidden}>{items.map(entry => <li key={entry.title}>{entry.title}, {entry.text}</li>)}</Box>
    {/* Keyed by the line, so each one plays its entrance. */}
    <Box aria-hidden="true" sx={{ minHeight: 24 }}>
      <Box key={item.title} sx={{ animation: `${lineIn} 520ms cubic-bezier(0.22, 1, 0.36, 1) both` }}>{line(item)}</Box>
    </Box>
    {/* where it is in the round */}
    <Stack aria-hidden="true" direction="row" justifyContent="center" gap={0.75} sx={{ mt: 1.5 }}>
      {items.map((entry, at) => <Box key={entry.title} sx={{ width: at === index ? 16 : 6, height: 6, borderRadius: 3, transition: 'width 320ms ease, background-color 320ms ease',
        bgcolor: theme => at === index ? theme.palette.text.primary : theme.tokens.fillSecondary }} />)}
    </Stack>
  </Box>
}
