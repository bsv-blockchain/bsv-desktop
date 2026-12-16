/**
 * The header of a top-level view (Payments, Contacts, Activity, Apps, Settings): a small title that
 * leaves the content area to the content.
 *
 * - The description that used to sit under the title is a tooltip on the title (on hover or focus,
 *   and on click when the view has no menu). Screen readers get it as the title's description.
 * - A view with actions of its own has a chevron after the title, as Slack's channel and workspace
 *   names do: the title and chevron are one button that opens a menu, with the description at its
 *   top and the view's actions under it.
 * - `actions` sit at the right of the row (a primary button, a search field, a network chip).
 *
 * The title stays the page's h1, with the button inside it.
 */
import { useId, useState, type ElementType, type ReactNode } from 'react'
import { Box, ButtonBase, Divider, ListItemIcon, ListItemText, Menu, MenuItem, Stack, Tooltip, Typography, type SxProps, type Theme } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from './icons'

/**
 * The title and description at the top of the menu, for sighted people only (screen readers have
 * the description on the title). MUI's menu gives its first child the focus and a tab stop when it
 * opens; this flag (as on Divider) passes them on to the first action instead.
 */
function MenuIntro({ title, description }: { title: string; description: string }) {
  return <Box component="li" aria-hidden="true" sx={{ px: 2, pt: 0.75, pb: 1.25 }}>
    <Typography variant="subtitle2" fontWeight={700}>{title}</Typography>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ textWrap: 'pretty' }}>{description}</Typography>
  </Box>
}
MenuIntro.muiSkipListHighlight = true

export interface ViewMenuItem {
  id: string
  label: string
  /** a second line under the label */
  hint?: string
  icon?: ElementType
  disabled?: boolean
  danger?: boolean
  /** a line above this item, to group the menu */
  dividerBefore?: boolean
  onClick: () => void
}

export default function ViewHeader({ title, description, menu, actions, sx }: {
  title: string
  description?: string
  menu?: ViewMenuItem[]
  actions?: ReactNode
  sx?: SxProps<Theme>
}) {
  const id = useId()
  const menuId = `${id}-menu`
  const descriptionId = `${id}-description`
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [tip, setTip] = useState(false)
  const hasMenu = !!menu?.length
  // MUI's theme isn't told the direction (the page's dir is), so the menu and tooltip open from the title's start by hand.
  const { i18n } = useTranslation()
  const start = i18n.dir?.(i18n.language) === 'rtl' ? 'right' : 'left'
  const titleText = <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</Box>
  // With nothing to open, the title is just text: no tab stop that does nothing.
  const button = !hasMenu && !description ? titleText : (
    <ButtonBase
      disableRipple
      aria-describedby={description ? descriptionId : undefined}
      {...(hasMenu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': anchor ? true : undefined, 'aria-controls': anchor ? menuId : undefined } : {})}
      onClick={event => { if (hasMenu) { setTip(false); setAnchor(event.currentTarget) } else setTip(open => !open) }}
      sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.5, maxWidth: '100%', px: 1, py: 0.5, mx: -1, borderRadius: 2, font: 'inherit', color: 'inherit', textAlign: 'start',
        cursor: hasMenu ? 'pointer' : description ? 'help' : 'default',
        '&:hover': hasMenu ? { bgcolor: theme => theme.tokens.fillTertiary } : {},
        '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 1 },
      }}
    >
      {titleText}
      {hasMenu && <ChevronDownIcon aria-hidden="true" sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0, mt: '2px', transition: 'transform 140ms ease', transform: anchor ? 'rotate(180deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />}
    </ButtonBase>
  )
  return (
    // In a narrow window (or zoomed in), the actions drop under the title once it would be cut to
    // under 9rem, rather than squeezing it to a letter (Settings' search opens to 300px).
    <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={2} rowGap={1} sx={[{ mb: 2, minHeight: 40 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      <Typography variant="h1" sx={{ flex: 1, minWidth: 'min(9rem, 100%)', m: 0, fontSize: 20, fontWeight: 600, lineHeight: 1.3, letterSpacing: '-0.01em', display: 'flex' }}>
        {description
          ? <Tooltip title={description} open={tip && !anchor} onOpen={() => setTip(true)} onClose={() => setTip(false)} placement={start === 'left' ? 'bottom-start' : 'bottom-end'} enterDelay={400} enterNextDelay={200} describeChild>{button}</Tooltip>
          : button}
      </Typography>
      {description && <Box id={descriptionId} sx={visuallyHidden}>{description}</Box>}
      {actions && <Stack direction="row" alignItems="center" gap={1} sx={{ flexShrink: 0, maxWidth: '100%', ml: 'auto' }}>{actions}</Stack>}
      {hasMenu && <Menu id={menuId} anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: start }} transformOrigin={{ vertical: 'top', horizontal: start }}
        slotProps={{ paper: { sx: { minWidth: 260, maxWidth: 340, mt: 0.5 } } }} MenuListProps={{ 'aria-label': title }}>
        {/* One flat list: MUI counts the menu's children to find the first item to focus. */}
        {[
          ...(description ? [<MenuIntro key="intro" title={title} description={description} />, <Divider key="intro-divider" sx={{ my: 0.5 }} />] : []),
          ...menu!.flatMap(item => [
            ...(item.dividerBefore ? [<Divider key={`${item.id}-divider`} sx={{ my: 0.5 }} />] : []),
            <MenuItem key={item.id} disabled={item.disabled} onClick={() => { setAnchor(null); item.onClick() }} sx={item.danger ? { color: theme => theme.tokens.error } : undefined}>
              {item.icon && <ListItemIcon sx={item.danger ? { color: 'inherit' } : undefined}><item.icon fontSize="small" /></ListItemIcon>}
              <ListItemText primary={item.label} secondary={item.hint} secondaryTypographyProps={{ sx: { textWrap: 'pretty' } }} />
            </MenuItem>,
          ]),
        ]}
      </Menu>}
    </Stack>
  )
}
