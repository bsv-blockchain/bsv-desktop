import { groupedIdentifier, isIdentifier } from '../../../components/sigil/identityDisplay'
/**
 * The rows and grouped cards shared by Settings (device-wide preferences) and Wallet settings
 * (the open wallet's own), so both pages look and behave the same. Every row reads label and
 * description on the left, its control or destination on the right; cards have no borders, rows
 * are separated by inset hairlines.
 */
import { useId, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, Paper, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'

import { ChevronForwardIcon } from '../../../components/icons'
import { ShortcutKeys } from '../../../components/shell/Kbd'
import { ariaKeyShortcuts, isMacPlatform } from '../../../components/shell/shortcuts'
import { ROVING_LIST_SX, ROVING_ROW_SX, useRovingList } from '../useRovingList'
import { groupRuns } from './settingsHub'

export type Tone = 'default' | 'warning' | 'danger'
interface RowBase { id: string; text: string[]; title: string; description: string }
/** A preference changed in place: a toggle, a select or a button on the right. */
export interface ControlRowSpec extends RowBase { kind: 'control'; render: (ids: { titleId: string; hintId: string }) => ReactNode }
/** A row that opens a page or a dialog. */
export interface LinkRowSpec extends RowBase { kind: 'link'; to?: string; onClick?: () => void; value?: string; valueTone?: Tone; tone?: Tone; shortcut?: string }
export type RowSpec = ControlRowSpec | LinkRowSpec
/** A group of rows on one card. Without a title the card stands alone (no heading above it). */
export interface SectionSpec { id: string; title?: string; rows: RowSpec[] }

/**
 * Row hover and press on a card. In light mode a 4% tint of the text colour came out the same grey
 * as the page behind the card (#F6F6F6), so a hovered row read as a hole; it's a step deeper there.
 */
export const rowHover = (theme: Theme) => alpha(theme.palette.text.primary, theme.palette.mode === 'light' ? 0.07 : 0.04)
export const rowPressed = (theme: Theme) => alpha(theme.palette.text.primary, theme.palette.mode === 'light' ? 0.11 : 0.08)
export const tonal = (amount: number) => (theme: Theme) => alpha(theme.palette.text.primary, amount)
export const focusRing = { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: 2 } as const
/** Secondary actions: filled-tonal; only the one next step on the page is contained. */
export const TONAL_BUTTON_SX = {
  bgcolor: tonal(0.07), color: 'text.primary', px: 2, whiteSpace: 'nowrap',
  '&:hover': { bgcolor: tonal(0.1) }, '&:active': { bgcolor: tonal(0.14) }, '&:focus-visible': focusRing,
} as const
/** Rows sit flush in their surface; hairlines between them start at the left padding. */
export const ROW_PX = 2.5
const ROW_SX = {
  position: 'relative',
  // A quiet line between rows: the faint hairline colour, inset on both sides (it floats inside the
  // card), half a pixel on sharp screens.
  '&::before': {
    content: '""', position: 'absolute', top: 0, left: (theme: Theme) => theme.spacing(ROW_PX), right: (theme: Theme) => theme.spacing(ROW_PX),
    height: '1px', bgcolor: (theme: Theme) => theme.tokens.hairline, pointerEvents: 'none', transition: 'opacity 80ms ease',
    '@media (min-resolution: 2dppx)': { height: '0.5px' },
  },
  // A link row under the pointer or keyboard has its own fill: the lines above and below it step aside.
  // (Control rows have no fill, so their lines stay.)
  '&.MuiButtonBase-root:hover::before, &.MuiButtonBase-root:focus-visible::before': { opacity: 0 },
  '&.MuiButtonBase-root:hover + [data-settings-row]::before, &.MuiButtonBase-root:focus-visible + [data-settings-row]::before': { opacity: 0 },
} as const
/**
 * …except above the first row of a surface. `:not(* + *)` is "no element before it", as
 * :first-child, which Emotion warns about (it breaks when styles are rendered on the server).
 */
const FIRST_ROW_SX = {
  '& > [data-settings-row]:not(* + *)::before, & > [data-settings-run]:not(* + *) > [data-settings-row]:not(* + *)::before': { display: 'none' },
} as const

const toneColor = (tone?: Tone) => tone === 'danger' ? 'error.main' : tone === 'warning' ? 'warning.main' : undefined

function ControlRow({ row }: { row: ControlRowSpec }) {
  const id = useId()
  const titleId = `${id}-title`
  const hintId = `${id}-hint`
  return <Box data-settings-row sx={{ ...ROW_SX, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' }, gap: { xs: 1.5, sm: 3 }, px: ROW_PX, py: 1.75, minHeight: 60 }}>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography id={titleId} variant="subtitle2">{row.title}</Typography>
      <Typography id={hintId} variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{row.description}</Typography>
    </Box>
    <Box sx={{ flexShrink: 0, display: 'flex', justifyContent: { xs: 'flex-start', sm: 'flex-end' } }}>{row.render({ titleId, hintId })}</Box>
  </Box>
}

function LinkRow({ row, rowProps }: { row: LinkRowSpec; rowProps: ReturnType<ReturnType<typeof useRovingList>['itemProps']> }) {
  const id = useId()
  const titleId = `${id}-title`
  const hintId = `${id}-hint`
  const valueId = `${id}-value`
  // No ripple (it grows from the click point and never fills the row): the press is the whole row's fill.
  return <Button
    disableRipple
    data-settings-row
    {...(row.to ? { component: RouterLink, to: row.to } : { onClick: row.onClick })}
    {...rowProps}
    // Named by its whole visible text (title, value, description), so speech users can say what
    // they see (WCAG 2.5.3).
    aria-keyshortcuts={row.shortcut ? ariaKeyShortcuts(row.shortcut, isMacPlatform()) : undefined}
    sx={{
      ...ROW_SX,
      display: 'flex', alignItems: 'center', gap: 2, px: ROW_PX, py: 1.75, minHeight: 60, width: '100%', borderRadius: 0,
      color: 'text.primary', textAlign: 'left', justifyContent: 'flex-start', fontWeight: 400,
      ...ROVING_ROW_SX,
      '&:hover, &:focus-visible': { bgcolor: rowHover },
      '&:active': { bgcolor: rowPressed, transform: 'none' },
      transition: 'background-color 80ms ease',
    }}
  >
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography id={titleId} variant="subtitle2" color={toneColor(row.tone)}>{row.title}</Typography>
      <Typography id={hintId} variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{row.description}</Typography>
    </Box>
    {row.value && <Typography id={valueId} variant="body2" noWrap color={toneColor(row.valueTone) || 'text.secondary'} sx={{ flexShrink: 0, maxWidth: 200, display: { xs: 'none', sm: 'block' } }}>{row.value}</Typography>}
    {row.shortcut && <ShortcutKeys shortcut={row.shortcut} sx={{ display: { xs: 'none', md: 'inline-flex' } }} />}
    <ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
  </Button>
}

/** A run of navigation rows: one Tab stop, Up and Down move between them. */
function LinkRows({ rows }: { rows: LinkRowSpec[] }) {
  const roving = useRovingList(rows.length)
  return <Box data-settings-run {...roving.containerProps} sx={ROVING_LIST_SX}>
    {rows.map((row, index) => <LinkRow key={row.id} row={row} rowProps={roving.itemProps(index)} />)}
  </Box>
}

/** One borderless card of rows, under its heading when it has one. */
export function SettingsSection({ section }: { section: SectionSpec }) {
  const headingId = `settings-${section.id}-heading`
  const card = <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden', bgcolor: 'background.paper', ...FIRST_ROW_SX }}>
    {groupRuns(section.rows).map(run => run.kind === 'link'
      ? <LinkRows key={run.rows[0].id} rows={run.rows as LinkRowSpec[]} />
      : run.rows.map(row => <ControlRow key={row.id} row={row as ControlRowSpec} />))}
  </Paper>
  if (!section.title) return <Box sx={{ mb: 4 }}>{card}</Box>
  return <Box component="section" aria-labelledby={headingId} sx={{ mb: 4 }}>
    <Typography id={headingId} component="h2" variant="subtitle1" sx={{ fontWeight: 500, mb: 1, px: 0.5 }}>{section.title}</Typography>
    {card}
  </Box>
}

/** A long key shortened for display: the full key is in the title and the copy button. */
export function shortKey(key: string) {
  return key && isIdentifier(key) ? groupedIdentifier(key) : key.length > 20 ? `${key.slice(0, 8)}…${key.slice(-6)}` : key
}
