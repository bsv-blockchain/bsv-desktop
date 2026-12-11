import { useState } from 'react'
import { Box, ButtonBase, IconButton, Menu, MenuItem, Stack, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon, CloseIcon } from '../../../components/icons'
import { ALL_CATEGORIES, splitCategories, type AppCategory } from './appsModel'

const chipSx = (on: boolean) => ({
  flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 32, px: 1.5, borderRadius: 999,
  typography: 'body2', fontWeight: on ? 600 : 500, color: on ? 'text.primary' : 'text.secondary',
  bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, on ? 0.12 : 0.04),
  transition: 'background-color 120ms, color 120ms',
  '&:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, on ? 0.14 : 0.07), color: 'text.primary' },
  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: 2 },
})
const count = (n: number) => <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>{n}</Box>

/**
 * The directory's categories in one row that never wraps (Raycast Store): All, the categories with
 * a few apps each, and More for the rest. A category picked from More takes More's place, with ×
 * to go back to All. Each chip says whether it is chosen; the row is named for screen readers.
 */
export default function CategoryFilter({ categories, value, total, onChange }: {
  categories: AppCategory[]
  value: string
  /** apps in the whole directory, for the All chip */
  total: number
  onChange: (next: string) => void
}) {
  const { t } = useTranslation()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  if (categories.length < 2) return null
  const { shown, more } = splitCategories(categories)
  const fromMore = more.find(category => category.key === value)

  return <Stack role="group" aria-label={t('apps_v2_categories')} direction="row" alignItems="center" gap={1}
    sx={{ mb: 3, overflowX: 'auto', scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' }, py: 0.5, px: 0.25, mx: -0.25,
      // a soft fade where the row runs out of room
      maskImage: 'linear-gradient(to right, #000 calc(100% - 32px), transparent)' }}>
    {[{ key: ALL_CATEGORIES, label: t('apps_v2_category_all'), count: total }, ...shown].map(chip =>
      <ButtonBase key={chip.key} aria-pressed={value === chip.key} onClick={() => onChange(chip.key)} sx={chipSx(value === chip.key)}>{chip.label}{count(chip.count)}</ButtonBase>)}
    {fromMore
      ? <Box sx={{ ...chipSx(true), pr: 0.5, '&:hover': {} }}>
          <ButtonBase aria-pressed onClick={event => setMenu(event.currentTarget)} aria-haspopup="menu" sx={{ font: 'inherit', color: 'inherit', gap: 0.75, borderRadius: 999 }}>{fromMore.label}{count(fromMore.count)}</ButtonBase>
          <IconButton size="small" aria-label={t('apps_v2_category_clear', { name: fromMore.label })} onClick={() => onChange(ALL_CATEGORIES)} sx={{ p: 0.25, color: 'text.secondary' }}><CloseIcon sx={{ fontSize: 15 }} /></IconButton>
        </Box>
      : more.length > 0 && <ButtonBase aria-haspopup="menu" aria-expanded={!!menu} onClick={event => setMenu(event.currentTarget)} sx={chipSx(false)}>
          {t('apps_v2_category_more')}{count(more.length)}<ChevronDownIcon aria-hidden="true" sx={{ fontSize: 15, ml: -0.25 }} />
        </ButtonBase>}
    <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} slotProps={{ paper: { sx: { maxHeight: 360, minWidth: 220 } } }}>
      {more.map(category => <MenuItem key={category.key} selected={category.key === value} onClick={() => { onChange(category.key); setMenu(null) }} sx={{ gap: 2 }}>
        <Typography variant="body2" sx={{ flex: 1 }}>{category.label}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{category.count}</Typography>
      </MenuItem>)}
    </Menu>
  </Stack>
}
