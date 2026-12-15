/**
 * Messages' rail, at the left edge of the card (Slack's, in BSV Browser's style): Direct
 * messages, Threads, then one tile per workspace, and "+" (Start a workspace, Join with a link)
 * at the bottom. Picking Direct messages or a workspace changes the list beside the rail;
 * Threads opens the Threads view.
 *
 * Each item shows where the unread is (a count on its corner). A workspace you're waiting to
 * join is dimmed, with a clock. Names are in tooltips and in each item's accessible name.
 *
 * Keyboard: the items are a vertical tab list. Tab reaches the picked one; ↑ ↓ Home End move
 * between them; Enter or Space picks.
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Box, ButtonBase, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { AddIcon, ChatbubbleOutlineIcon, ChatbubblesOutlineIcon, LinkOutlineIcon, TimeOutlineIcon } from '../../../components/icons'
import { cleanIcon } from '../../../services/messaging/spaces'
import { DMS, gridMove, spaceHue } from './messagesModel'
import { sigilPalette } from '../../../components/sigil/sigilModel'

export const THREADS = 'threads'
export const RAIL_PANEL_ID = 'msg-rail-panel'

export interface RailWorkspace { id: string; name: string; icon?: string; waiting: boolean; unread: number }

export default function Rail ({ selected, dmsUnread, threadsUnread, workspaces, disabled, onPick, onStartWorkspace, onJoinLink }: {
  /** DMS, THREADS or a workspace id */
  selected: string
  dmsUnread: number
  threadsUnread: number
  workspaces: RailWorkspace[]
  disabled?: boolean
  onPick: (item: string) => void
  onStartWorkspace: () => void
  onJoinLink: () => void
}) {
  const { t } = useTranslation()
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null)
  const list = useRef<HTMLDivElement | null>(null)
  const ids = [DMS, THREADS, ...workspaces.map(w => w.id)]
  const focusable = ids.includes(selected) ? selected : DMS

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])]
    const index = tabs.indexOf(document.activeElement as HTMLElement)
    if (index < 0) return
    // A vertical list: ↑ ↓ Home End (← → are left to the page).
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return
    const next = gridMove(index, event.key, 1, tabs.length)
    if (next === undefined) return
    event.preventDefault()
    tabs[next].focus()
  }
  const unreadLabel = (n: number) => (n > 0 ? `, ${t('msg_unread_count', { count: n })}` : '')

  return <Box sx={{ width: 64, flexShrink: 0, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', py: 1.5, gap: 1, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Box ref={list} role="tablist" aria-orientation="vertical" aria-label={t('msg_title')} onKeyDown={onKeyDown}
      sx={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, overflowY: 'auto', overflowX: 'hidden', py: 0.5,
        scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
      <RailItem id={DMS} label={t('msg_dms')} caption={t('msg_rail_dms')} aria={`${t('msg_dms')}${unreadLabel(dmsUnread)}`} selected={selected === DMS} focusable={focusable === DMS} count={dmsUnread} onPick={onPick}>
        <ChatbubblesOutlineIcon sx={{ fontSize: 21 }} />
      </RailItem>
      <RailItem id={THREADS} label={t('msg_threads')} caption={t('msg_threads')} aria={`${t('msg_threads')}${unreadLabel(threadsUnread)}`} selected={selected === THREADS} focusable={focusable === THREADS} count={threadsUnread} onPick={onPick} controls="msg-main">
        <ChatbubbleOutlineIcon sx={{ fontSize: 20 }} />
      </RailItem>
      {workspaces.length > 0 && <Box aria-hidden sx={{ width: 28, height: '1px', flexShrink: 0, my: 0.5, bgcolor: theme => theme.tokens.separator }} />}
      {workspaces.map(w => {
        const tip = w.waiting ? `${w.name} · ${t('msg_ws_waiting_join')}` : w.name
        return <RailItem key={w.id} id={w.id} label={tip} aria={`${tip}${unreadLabel(w.unread)}`} selected={selected === w.id} focusable={focusable === w.id} count={w.unread} tile dimmed={w.waiting} onPick={onPick}
          corner={w.waiting ? <Box aria-hidden sx={{ position: 'absolute', right: -4, bottom: -4, width: 18, height: 18, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'background.paper', color: 'text.secondary', boxShadow: theme => `0 0 0 1px ${theme.tokens.separator}` }}><TimeOutlineIcon sx={{ fontSize: 12 }} /></Box> : undefined}>
          <WorkspaceBadge id={w.id} name={w.name} icon={w.icon} size={40} />
        </RailItem>
      })}
    </Box>

    <Tooltip title={t('msg_ws_add')} placement="right">
      <span>
        <IconButton disabled={disabled} onClick={event => setAddMenu(event.currentTarget)} aria-label={t('msg_ws_add')} aria-haspopup="menu" aria-expanded={!!addMenu || undefined} aria-controls={addMenu ? 'msg-rail-add' : undefined}
          sx={{ width: 40, height: 40, borderRadius: '12px', color: 'text.secondary', border: '1px dashed', borderColor: theme => theme.tokens.separator, '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary } }}>
          <AddIcon sx={{ fontSize: 20 }} />
        </IconButton>
      </span>
    </Tooltip>
    <Menu id="msg-rail-add" anchorEl={addMenu} open={!!addMenu} onClose={() => setAddMenu(null)} anchorOrigin={{ vertical: 'top', horizontal: 'right' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }} MenuListProps={{ 'aria-label': t('msg_ws_add') }}>
      <MenuItem onClick={() => { setAddMenu(null); onStartWorkspace() }}><ListItemIcon><AddIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_start')}</ListItemText></MenuItem>
      <MenuItem onClick={() => { setAddMenu(null); onJoinLink() }}><ListItemIcon><LinkOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_join_link')}</ListItemText></MenuItem>
    </Menu>
  </Box>
}

/** One rail item: an icon (or a workspace's tile), a bar beside it when picked, and a count on its corner. */
function RailItem ({ id, label, caption, aria, selected, focusable, count, tile, dimmed, corner, controls = RAIL_PANEL_ID, onPick, children }: {
  /** a short word under the icon (Slack's rail has them), so DMs and Threads tell apart at a glance */
  caption?: string
  id: string; label: string; aria: string; selected: boolean; focusable: boolean; count: number; tile?: boolean; dimmed?: boolean; corner?: ReactNode
  controls?: string; onPick: (id: string) => void; children: ReactNode
}) {
  return <Box sx={{ position: 'relative', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
    {/* The picked item's bar, at the rail's edge. */}
    <Box aria-hidden sx={{ position: 'absolute', left: 0, top: caption ? 20 : '50%', width: 4, height: selected ? 24 : 0, transform: 'translateY(-50%)', borderRadius: '0 4px 4px 0', bgcolor: 'text.primary', transition: 'height 140ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
    <Tooltip title={label} placement="right" disableInteractive>
      <ButtonBase role="tab" id={`msg-rail-${id}`} aria-selected={selected} aria-controls={controls} aria-label={aria} tabIndex={focusable ? 0 : -1} onClick={() => onPick(id)}
        sx={{ position: 'relative', width: 40, height: 40, borderRadius: '12px', color: selected ? 'text.primary' : 'text.secondary',
          bgcolor: theme => (!tile && selected ? theme.tokens.fillSecondary : 'transparent'),
          // A selected workspace looks like the others: the bar on the left marks it.
          '& > .rail-face': { opacity: dimmed ? 0.45 : 1, transition: 'opacity 120ms' },
          '&:hover': { color: 'text.primary', bgcolor: theme => (tile ? 'transparent' : theme.tokens.fillSecondary), '& > .rail-face': { opacity: dimmed ? 0.7 : 1 } },
          '&.Mui-focusVisible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 } }}>
        <Box className="rail-face" sx={{ display: 'grid', placeItems: 'center' }}>{children}</Box>
        {corner}
        {count > 0 && <Box component="span" aria-hidden sx={{ position: 'absolute', top: -5, right: -7, minWidth: 18, height: 18, px: 0.5, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 10, fontWeight: 700, lineHeight: 1,
          bgcolor: 'text.primary', color: 'background.default', boxShadow: theme => `0 0 0 2px ${theme.tokens.fillTertiary}`, fontVariantNumeric: 'tabular-nums' }}>{count > 99 ? '99+' : count}</Box>}
      </ButtonBase>
    </Tooltip>
    {caption && <Box component="span" aria-hidden onClick={() => onPick(id)} sx={{ mt: 0.25, maxWidth: 60, fontSize: 10, fontWeight: 600, lineHeight: 1.2, textAlign: 'center', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: selected ? 'text.primary' : 'text.secondary' }}>{caption}</Box>}
  </Box>
}

/**
 * A workspace's picture: the one its admins set (a small data URL, checked again here before it's
 * drawn), else its initials on a rounded square in the workspace's own colour (from its id, toned
 * like people's faces, so tiles side by side tell apart at a glance and stay readable in both modes).
 */
export function WorkspaceBadge ({ id, name, icon, size }: { id?: string; name: string; icon?: string; size: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(w => [...w][0] ?? '').join('').toUpperCase()
  const picture = cleanIcon(icon)
  const radius = size >= 40 ? '12px' : size >= 32 ? '10px' : '7px'
  if (picture) return <Box component="img" src={picture} alt="" aria-hidden draggable={false} sx={{ width: size, height: size, flexShrink: 0, borderRadius: radius, objectFit: 'cover', display: 'block', bgcolor: theme => theme.tokens.fillSecondary }} />
  const tone = (dark: boolean) => sigilPalette(spaceHue(id ?? name), dark)
  return <Box aria-hidden sx={{ width: size, height: size, flexShrink: 0, borderRadius: radius, display: 'grid', placeItems: 'center', fontSize: size * 0.38, fontWeight: 700,
    bgcolor: theme => tone(theme.palette.mode === 'dark').background, color: theme => tone(theme.palette.mode === 'dark').foreground }}>
    {initials || <ChatbubblesOutlineIcon sx={{ fontSize: size * 0.55 }} />}
  </Box>
}
