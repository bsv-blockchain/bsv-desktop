/**
 * A small (i) after a line of text that opens the details in a popover: the page says the
 * essentials, and the rest is one click away (progressive disclosure). Keyboard and screen
 * reader friendly: a named button, Escape or a click outside closes it, focus returns.
 */
import { useId, useState, type ReactNode } from 'react'
import { Box, IconButton, Popover, Typography } from '@mui/material'
import { InformationCircleOutlineIcon } from './icons'

export default function InfoPopover ({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const id = useId()
  return <>
    <IconButton size="small" aria-label={label} aria-haspopup="dialog" aria-expanded={!!anchor} aria-controls={anchor ? id : undefined}
      onClick={event => setAnchor(event.currentTarget)}
      sx={{ p: 0.25, ml: 0.25, verticalAlign: '-4px', color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
      <InformationCircleOutlineIcon sx={{ fontSize: 18 }} />
    </IconButton>
    <Popover id={id} open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}
      slotProps={{ paper: { role: 'dialog', 'aria-label': title || label, sx: { mt: 0.75, p: 2, maxWidth: 340, borderRadius: 3, bgcolor: theme => theme.tokens.surfaceRaised } } as any }}>
      {title && <Typography variant="subtitle2" component="p" sx={{ mb: 0.75 }}>{title}</Typography>}
      <Box sx={{ typography: 'body2', color: 'text.secondary', '& p': { m: 0 }, '& p + p': { mt: 1 } }}>{children}</Box>
    </Popover>
  </>
}
