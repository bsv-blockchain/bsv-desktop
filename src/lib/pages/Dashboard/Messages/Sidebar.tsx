/**
 * The list beside the rail (Rail.tsx), showing only what the rail has picked:
 *
 * - Direct messages: search, Requests (chats, and workspace and channel invitations), every DM
 *   and group chat (they're outside workspaces), and a quiet New chat row.
 * - A workspace: its name with a ⌄ menu (Invite people, Invite link, Workspace settings, Leave
 *   workspace), the people waiting at your invite links ("X asks to join", Let in / Turn away),
 *   its Channels, Browse channels and Create a channel. A workspace you're waiting to join says
 *   so.
 *
 * Rows open on click; each has a menu (⋯ on hover, or right-click) from the page.
 */
import { memo, useId, useState, type ReactNode } from 'react'
import { Box, ButtonBase, Divider, IconButton, InputAdornment, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { CopyArt } from '../../../components/art/CopyArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { AddIcon, ArchiveOutlineIcon, ChevronDownIcon, ChevronForwardIcon, EllipsisHorizontalIcon, LinkOutlineIcon, LockClosedOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, PersonAddOutlineIcon, SearchIcon, SettingsOutlineIcon, TimeOutlineIcon, TrashOutlineIcon } from '../../../components/icons'
import type { ChatSummary, Messenger, MessengerSnapshot } from '../../../services/messaging/messenger'
import { useRowMenu } from '../RowMenu'
import { HashIcon } from './messageIcons'
import { DMS, railOf, requestKind, sortChats, splitAgents, shownText } from './messagesModel'
import { useIsAgent } from './agents'
import { satsLabel } from './commandModel'
import { chatTitle, titleIsGenerated, waitingForOtherDevice } from './names'
import { ChatAvatar, type FaceOf } from './PersonAvatar'
import { RAIL_PANEL_ID, WorkspaceBadge } from './Rail'
import { KnockCard } from './WorkspaceSheets'

const caps = { textTransform: 'uppercase', letterSpacing: '0.04em' } as const

export interface SidebarProps {
  messenger: Messenger | null
  snapshot: MessengerSnapshot
  nameOf: (key: string) => string
  faceOf: FaceOf
  query: string
  onQuery: (q: string) => void
  /** what the rail has picked: DMS or a workspace id */
  rail: string
  selected: string
  onSelect: (chat: string) => void
  onWorkspaceSettings: () => void
  onInviteWorkspace: () => void
  onInviteLink: () => void
  onLeaveWorkspace: () => void
  onBrowse: () => void
  onCreateChannel: () => void
  onNewChat: () => void
  rowMenu: ReturnType<typeof useRowMenu<string>>
  when: (iso: string) => string
}

export default function Sidebar (p: SidebarProps) {
  const { t } = useTranslation()
  const { snapshot, nameOf, faceOf, messenger, query } = p
  const me = snapshot.me?.w ?? ''
  const isAgent = useIsAgent()
  const [agentsOpen, setAgentsOpen] = useAgentsOpen()
  const agentsId = useId()
  const sorted = sortChats(snapshot.chats)
  const workspaceIds = sorted.workspaces.map(w => w.id)
  const ws = p.rail === DMS ? undefined : sorted.workspaces.find(w => w.id === p.rail)
  const wsName = (w?: ChatSummary) => w?.x?.name ?? w?.name ?? ''
  const loading = snapshot.status === 'starting' && !messenger

  const preview = (c: ChatSummary) => {
    if (c.state === 'request') {
      const kind = requestKind(c)
      const from = nameOf(c.createdBy)
      if (kind === 'workspace') return t('msg_ws_request', { name: from, workspace: c.name ?? '' })
      if (kind === 'channel') {
        const w = sorted.workspaces.find(x => x.id === (c.space?.ws ?? c.x?.ws))
        return w ? t('msg_ch_request', { name: from, channel: c.name ?? '', workspace: wsName(w) }) : t('msg_ch_request_short', { name: from, channel: c.name ?? '' })
      }
      return t('msg_request_preview')
    }
    const group = c.others.length > 1 || !!c.name
    if (waitingForOtherDevice(c, snapshot.me?.d) && !c.last) return t('msg_waiting_other_device')
    if ((c.state === 'waiting' && !waitingForOtherDevice(c, snapshot.me?.d)) || c.state === 'joining') return t('msg_waiting_preview')
    if (!c.last) return t('msg_no_messages_preview')
    // A command's card reads as its line ("You: /pay @Alice 1,000 sats"); a request as what it asks for.
    const what = c.last.deleted ? t('msg_deleted')
      : c.last.kind === 'request' && c.last.request ? t('msg_cmd_request_preview', { amount: satsLabel(c.last.request.sats) })
      : c.last.kind === 'payment' ? (c.last.payment?.verb && c.last.body ? c.last.body : t('msg_payment_preview'))
      : shownText(c.last, nameOf)
    return `${c.last.own ? `${t('msg_you')}: ` : group ? `${nameOf(c.last.person)}: ` : ''}${what}`
  }
  const chatRow = (c: ChatSummary) => {
    const request = c.state === 'request'
    const kind = requestKind(c)
    const title = kind === 'channel' ? `#${c.x?.name ?? c.name ?? ''}` : chatTitle(c, nameOf, t('msg_just_you'))
    const group = !request && (c.others.length > 1 || !!c.name)
    return <ChatRow key={c.id} id={c.id} title={title} quiet={kind !== 'channel' && titleIsGenerated(c, nameOf)} group={group} members={(request ? [c.createdBy] : c.others.slice(0, 3)).join(',')} me={me} faceOf={faceOf} preview={preview(c)} time={p.when(c.lastAt)}
      unread={c.unread} muted={!!c.muted} active={c.id === p.selected} menuOpen={p.rowMenu.opened?.item === c.id} onSelect={p.onSelect} rowProps={p.rowMenu.rowProps} openMenu={p.rowMenu.openFrom} />
  }
  const incoming = <Box aria-live="polite" sx={{ px: 1.5 }}>{snapshot.incoming && <IncomingCard incoming={snapshot.incoming} />}</Box>

  // ── A workspace ────────────────────────────────────────────────────────────
  if (ws) {
    const active = ws.state === 'active'
    const channels = active ? sorted.channels.get(ws.id) ?? [] : []
    const knocks = (ws.knocks ?? []).map(k => ({ ...k, workspace: wsName(ws) }))
    return <Box role="tabpanel" id={RAIL_PANEL_ID} aria-labelledby={`msg-rail-${ws.id}`} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <WorkspaceHeader id={ws.id} name={wsName(ws)} icon={ws.x?.icon} waiting={!active} disabled={!messenger} onInvite={p.onInviteWorkspace} onInviteLink={p.onInviteLink} onSettings={p.onWorkspaceSettings} onLeave={p.onLeaveWorkspace} deletable={active && !!messenger?.canDeleteWorkspace(ws.id)} />
      {incoming}
      <Box component="nav" aria-label={wsName(ws)} sx={{ flex: 1, overflowY: 'auto', px: 1, pb: 1.5 }}>
        {messenger && knocks.length > 0 && <Box aria-live="polite" sx={{ px: 0.5, pt: 0.5 }}>
          {knocks.map(k => <KnockCard key={k.person} ws={ws.id} person={k.person} name={nameOf(k.person)} workspace={k.workspace} icon={ws.x?.icon} messenger={messenger} faceOf={faceOf} />)}
        </Box>}
        {active
          ? <>
              <SectionTitle action={{ label: t('msg_ch_create'), onClick: p.onCreateChannel }}>{t('msg_channels')}</SectionTitle>
              <Box component="ul" sx={{ m: 0, p: 0 }}>
                {channels.map(c => <ChannelRow key={c.id} id={c.id} name={c.x?.name ?? c.name ?? ''} secret={!!c.x?.private} archived={!!c.x?.archived} joining={c.state !== 'active'}
                  unread={c.unread} muted={!!c.muted} active={c.id === p.selected} menuOpen={p.rowMenu.opened?.item === c.id} onSelect={p.onSelect} rowProps={p.rowMenu.rowProps} openMenu={p.rowMenu.openFrom} />)}
              </Box>
              <NavRow icon={<SearchIcon sx={{ fontSize: 17 }} />} label={t('msg_ch_browse')} onClick={p.onBrowse} quiet />
              <NavRow icon={<AddIcon sx={{ fontSize: 18 }} />} label={t('msg_ch_create')} onClick={p.onCreateChannel} quiet />
            </>
          : <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1.5, color: 'text.secondary' }}>
              <TimeOutlineIcon sx={{ fontSize: 16 }} /><Typography variant="caption">{t('msg_ws_waiting_title', { workspace: wsName(ws) })}</Typography>
            </Stack>}
      </Box>
    </Box>
  }

  // ── Direct messages ────────────────────────────────────────────────────────
  const q = query.trim().toLowerCase()
  const match = (title: string, c: ChatSummary) => !q || title.toLowerCase().includes(q) || (c.last?.body ?? '').toLowerCase().includes(q)
  // Channels of a workspace this profile isn't in (an invitation from outside it) stay reachable here.
  const orphans = snapshot.chats.filter(c => c.kind === 'channel' && railOf(c, workspaceIds) === DMS)
  // One-to-one chats with agents get their own section under the people (only when there are any).
  const split = splitAgents(sorted.dms, isAgent)
  const filterChats = (list: ChatSummary[]) => list.filter(c => match(c.kind === 'channel' ? c.x?.name ?? c.name ?? '' : chatTitle(c, nameOf, t('msg_just_you')), c))
  const dms = filterChats([...split.people, ...orphans])
  const agents = filterChats(split.agents)
  const agentsUnread = agents.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0)
  const requests = snapshot.requests.filter(c => match(chatTitle(c, nameOf, t('msg_just_you')), c))
  const nothingFound = !!q && !dms.length && !agents.length && !requests.length

  return <Box role="tabpanel" id={RAIL_PANEL_ID} aria-labelledby={`msg-rail-${DMS}`} sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
    <ListHeader title={t('msg_dms')} action={messenger ? { label: t('msg_new_chat'), onClick: p.onNewChat } : undefined} />
    <Box sx={{ px: 1.5, pb: 1 }}>
      <TextField size="small" fullWidth value={query} onChange={event => p.onQuery(event.target.value)} placeholder={t('msg_search')} inputProps={{ 'aria-label': t('msg_search') }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }} />
    </Box>
    {incoming}
    <Box component="nav" aria-label={t('msg_dms')} sx={{ flex: 1, overflowY: 'auto', px: 1, pb: 1.5 }}>
      {loading
        ? <SkeletonRegion label={t('msg_loading')}><SkeletonList count={5} icon /></SkeletonRegion>
        : <>
          {requests.length > 0 && <>
            <SectionTitle>{t('msg_requests', { count: requests.length })}</SectionTitle>
            <Box component="ul" sx={{ m: 0, p: 0 }}>{requests.map(chatRow)}</Box>
            {dms.length > 0 && <SectionTitle>{t('msg_chats')}</SectionTitle>}
          </>}
          <Box component="ul" sx={{ m: 0, p: 0 }}>{dms.map(chatRow)}</Box>
          {agents.length > 0 && <>
            <Box component="h2" sx={{ m: 0 }}>
              <Box component="button" type="button" onClick={() => setAgentsOpen(!agentsOpen)} aria-expanded={agentsOpen} aria-controls={agentsId}
                sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 0.75, px: 1.5, pt: 1.75, pb: 0.5, cursor: 'pointer', color: 'text.secondary', borderRadius: 2, '&:hover': { color: 'text.primary' }, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
                {agentsOpen ? <ChevronDownIcon aria-hidden sx={{ fontSize: 13 }} /> : <ChevronForwardIcon aria-hidden sx={{ fontSize: 13 }} />}
                <Typography variant="caption" fontWeight={700} sx={{ flex: 1, ...caps }}>{t('msg_agents')}</Typography>
                {!agentsOpen && agentsUnread > 0 && <Badge count={agentsUnread} label={t('msg_unread_count', { count: agentsUnread })} />}
              </Box>
            </Box>
            {agentsOpen && <Box component="ul" id={agentsId} sx={{ m: 0, p: 0 }}>{agents.map(chatRow)}</Box>}
          </>}
          {!q && messenger && <NavRow icon={<AddIcon sx={{ fontSize: 18 }} />} label={t('msg_new_chat')} onClick={p.onNewChat} quiet />}
          {nothingFound && <EmptyState compact art={<NoMatchArt scale={0.55} />} title={t('msg_no_match')} />}
        </>}
    </Box>
  </Box>
}

/** The list's title (Direct messages), with an action beside it (New chat). */
function ListHeader ({ title, action }: { title: string; action?: { label: string; onClick: () => void } }) {
  return <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, pt: 1.75, pb: 1.25, minHeight: 56 }}>
    <Typography component="h2" variant="subtitle1" fontWeight={700} noWrap sx={{ flex: 1 }}>{title}</Typography>
    {action && <Tooltip title={action.label}><IconButton size="small" aria-label={action.label} onClick={action.onClick} sx={{ color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}><AddIcon sx={{ fontSize: 18 }} /></IconButton></Tooltip>}
  </Stack>
}

/** A workspace's name, which opens its menu: Invite people, Invite link, Workspace settings, Leave workspace. */
function WorkspaceHeader ({ id, name, icon, waiting, disabled, onInvite, onInviteLink, onSettings, onLeave, deletable }: { id: string; name: string; icon?: string; waiting: boolean; disabled: boolean; onInvite: () => void; onInviteLink: () => void; onSettings: () => void; onLeave: () => void; /** nobody else is in it: Delete instead of Leave */ deletable: boolean }) {
  const { t } = useTranslation()
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const run = (action: () => void) => () => { setMenu(null); action() }
  return <Box sx={{ px: 1, pt: 1, pb: 0.5 }}>
    <ButtonBase onClick={event => setMenu(event.currentTarget)} disabled={disabled} aria-haspopup="menu" aria-expanded={!!menu || undefined} aria-controls={menu ? 'msg-ws-menu' : undefined}
      sx={{ width: '100%', justifyContent: 'flex-start', gap: 1.25, px: 1, py: 0.75, minHeight: 48, borderRadius: 3, textAlign: 'left', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
      <WorkspaceBadge id={id} name={name} icon={icon} size={28} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="span" variant="subtitle1" fontWeight={700} noWrap sx={{ display: 'block' }}>{name}</Typography>
        {waiting && <Typography variant="caption" color="text.secondary" noWrap component="span" sx={{ display: 'block' }}>{t('msg_ws_waiting_join')}</Typography>}
      </Box>
      <ChevronDownIcon aria-hidden sx={{ fontSize: 16, color: 'text.secondary' }} />
    </ButtonBase>
    <Menu id="msg-ws-menu" anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} MenuListProps={{ 'aria-label': name }} slotProps={{ paper: { sx: { minWidth: 240 } } }}>
      {!waiting && [
        <MenuItem key="invite" onClick={run(onInvite)}><ListItemIcon><PersonAddOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_invite_people')}</ListItemText></MenuItem>,
        <MenuItem key="link" onClick={run(onInviteLink)}><ListItemIcon><LinkOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_invite_link')}</ListItemText></MenuItem>,
        <MenuItem key="settings" onClick={run(onSettings)}><ListItemIcon><SettingsOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_settings')}</ListItemText></MenuItem>,
        <Divider key="d" component="li" role="separator" />,
      ]}
      <MenuItem onClick={run(onLeave)} sx={{ color: 'error.main' }}><ListItemIcon sx={{ color: 'inherit' }}>{deletable ? <TrashOutlineIcon fontSize="small" /> : <LogOutOutlineIcon fontSize="small" />}</ListItemIcon><ListItemText>{t(deletable ? 'msg_ws_delete' : 'msg_ws_leave')}</ListItemText></MenuItem>
    </Menu>
  </Box>
}

/** Whether the Agents section is open, kept on this computer. */
function useAgentsOpen (): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('messages-agents-open-v1') !== '0' } catch { return true } })
  return [open, (next: boolean) => { setOpen(next); try { localStorage.setItem('messages-agents-open-v1', next ? '1' : '0') } catch { /* storage unavailable */ } }]
}

// ── Pieces ───────────────────────────────────────────────────────────────────

function Badge ({ count, label, muted }: { count: number; label: string; muted?: boolean }) {
  return <Box component="span" aria-label={label} sx={{ minWidth: 20, height: 20, px: 0.75, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, flexShrink: 0, bgcolor: muted ? 'action.disabled' : 'text.primary', color: 'background.default' }}>{count}</Box>
}

function SectionTitle ({ children, action }: { children: ReactNode; action?: { label: string; onClick: () => void } }) {
  return <Stack direction="row" alignItems="center" sx={{ px: 1.5, pt: 1.75, pb: 0.5 }}>
    <Typography variant="caption" color="text.secondary" fontWeight={700} component="h2" sx={{ flex: 1, ...caps }}>{children}</Typography>
    {action && <Tooltip title={action.label}><IconButton size="small" aria-label={action.label} onClick={action.onClick} sx={{ width: 24, height: 24, color: 'text.secondary', mr: -0.5 }}><AddIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>}
  </Stack>
}

/** A one-line row: Threads, Browse channels, Create a channel. */
function NavRow ({ icon, label, onClick, active, unread = 0, quiet }: { icon: ReactNode; label: string; onClick: () => void; active?: boolean; unread?: number; quiet?: boolean }) {
  const { t } = useTranslation()
  return <Box component="button" type="button" onClick={onClick} aria-current={active ? 'page' : undefined}
    sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, height: 36, borderRadius: 2.5, cursor: 'pointer', color: quiet ? 'text.secondary' : 'text.primary',
      bgcolor: theme => (active ? theme.tokens.fillSecondary : 'transparent'), '&:hover': { bgcolor: theme => (active ? theme.tokens.fillSecondary : theme.tokens.fillTertiary), color: 'text.primary' },
      '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
    <Box sx={{ width: 20, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{icon}</Box>
    <Typography variant="body2" fontWeight={unread ? 700 : 500} noWrap sx={{ flex: 1 }}>{label}</Typography>
    {unread > 0 && <Badge count={unread} label={t('msg_unread_count', { count: unread })} />}
  </Box>
}

const ChannelRow = memo(function ChannelRow ({ id, name, secret, archived, joining, unread, muted, active, menuOpen, onSelect, rowProps, openMenu }: {
  id: string; name: string; secret: boolean; archived: boolean; joining: boolean; unread: number; muted: boolean; active: boolean; menuOpen: boolean
  onSelect: (chat: string) => void; rowProps: (id: string) => object; openMenu: (id: string, anchor: HTMLElement) => void
}) {
  const { t } = useTranslation()
  return <Box component="li" {...rowProps(id)} sx={{ listStyle: 'none', position: 'relative', '&:hover .chat-more, & .chat-more:focus-visible': { opacity: 1 }, '&:hover .chat-badge, &:has(.chat-more:focus-visible) .chat-badge': { opacity: 0 }, ...(menuOpen && { '& .chat-more': { opacity: 1 }, '& .chat-badge': { opacity: 0 } }) }}>
    <Box component="button" type="button" onClick={() => onSelect(id)} aria-current={active ? 'true' : undefined}
      sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, height: 36, borderRadius: 2.5, cursor: 'pointer',
        color: unread && !muted ? 'text.primary' : 'text.secondary', opacity: archived || joining ? 0.7 : 1,
        bgcolor: theme => active ? theme.tokens.fillSecondary : 'transparent', '&:hover': { bgcolor: theme => active ? theme.tokens.fillSecondary : theme.tokens.fillTertiary, color: 'text.primary' },
        ...(active && { color: 'text.primary' }),
        '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      <Box sx={{ width: 20, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        {secret ? <LockClosedOutlineIcon titleAccess={t('msg_ch_private')} sx={{ fontSize: 15 }} /> : <HashIcon aria-hidden sx={{ fontSize: 16 }} />}
      </Box>
      <Typography variant="body2" fontWeight={unread && !muted ? 700 : 500} noWrap sx={{ flex: 1 }}>{name}</Typography>
      {archived && <ArchiveOutlineIcon titleAccess={t('msg_ch_archived')} sx={{ fontSize: 14 }} />}
      {muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 14 }} />}
      <Box className="chat-badge" sx={{ minWidth: 28, display: 'flex', justifyContent: 'flex-end', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
        {unread > 0 && <Badge count={unread} muted={muted} label={t('msg_unread_count', { count: unread })} />}
      </Box>
    </Box>
    <Tooltip title={t('msg_more')}>
      <IconButton className="chat-more" size="small" aria-label={t('msg_chat_actions', { name: `#${name}` })} aria-haspopup="menu" aria-expanded={menuOpen || undefined} onClick={event => openMenu(id, event.currentTarget)}
        sx={{ position: 'absolute', top: 4, insetInlineEnd: 6, width: 28, height: 28, opacity: 0, color: 'text.secondary', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' }, '@media (hover: none)': { opacity: 1 } }}>
        <EllipsisHorizontalIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  </Box>
})

/** A chat (DM, group or request) in the list: face, title, last message, time, unread. */
export const ChatRow = memo(function ChatRow ({ id, title, quiet = false, group, members, me, faceOf, preview, time, unread, muted, active, menuOpen, onSelect, rowProps, openMenu }: {
  id: string; title: string; /** the title is only generated names: in the secondary text colour */ quiet?: boolean; group: boolean; members: string; me: string; faceOf: FaceOf; preview: string; time: string; unread: number; muted: boolean; active: boolean; menuOpen: boolean
  onSelect: (chat: string) => void; rowProps: (id: string) => object; openMenu: (id: string, anchor: HTMLElement) => void
}) {
  const { t } = useTranslation()
  return <Box component="li" {...rowProps(id)} sx={{
    listStyle: 'none', position: 'relative',
    // The time gives way to the ⋯ button on hover, focus or while its menu is open.
    '&:hover .chat-time, &:has(.chat-more:focus-visible) .chat-time': { opacity: 0 },
    '&:hover .chat-more, & .chat-more:focus-visible': { opacity: 1 },
    '@media (hover: none)': { '& .chat-time': { opacity: 0 }, '& .chat-more': { opacity: 1 } },
    ...(menuOpen && { '& .chat-time': { opacity: 0 }, '& .chat-more': { opacity: 1 } }),
  }}>
    <Box component="button" type="button" onClick={() => onSelect(id)} aria-current={active ? 'true' : undefined}
      sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1.5, px: 1.5, py: 1, borderRadius: 3, cursor: 'pointer',
        bgcolor: theme => active ? theme.tokens.fillSecondary : 'transparent', '&:hover': { bgcolor: theme => active ? theme.tokens.fillSecondary : theme.tokens.fillTertiary },
        '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      <ChatAvatar others={members ? members.split(',') : []} group={group} me={me} size={36} faceOf={faceOf} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" gap={0.75}>
          <Typography variant="body2" fontWeight={unread ? 700 : 600} noWrap sx={{ flex: 1, ...(quiet && { color: 'text.secondary' }) }}>{title}</Typography>
          {muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 14, color: 'text.secondary', flexShrink: 0 }} />}
          <Typography className="chat-time" variant="caption" color="text.secondary" sx={{ flexShrink: 0, minWidth: 28, textAlign: 'end', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>{time}</Typography>
        </Stack>
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="caption" color={unread ? 'text.primary' : 'text.secondary'} noWrap sx={{ flex: 1, display: 'block' }}>{preview}</Typography>
          {unread > 0 && <Badge count={unread} muted={muted} label={t('msg_unread_count', { count: unread })} />}
        </Stack>
      </Box>
    </Box>
    <Tooltip title={t('msg_more')}>
      <IconButton className="chat-more" size="small" aria-label={t('msg_chat_actions', { name: title })} aria-haspopup="menu" aria-expanded={menuOpen || undefined} onClick={event => openMenu(id, event.currentTarget)}
        sx={{ position: 'absolute', top: 7, insetInlineEnd: 10, width: 28, height: 28, opacity: 0, color: 'text.secondary', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
        <EllipsisHorizontalIcon sx={{ fontSize: 18 }} />
      </IconButton>
    </Tooltip>
  </Box>
})

// ── History arriving ─────────────────────────────────────────────────────────

function IncomingCard ({ incoming }: { incoming: { from: string; got: number; of: number } }) {
  const { t } = useTranslation()
  const text = incoming.from ? t('msg_incoming_from', { device: incoming.from }) : t('msg_incoming_other')
  const value = incoming.of > 0 ? Math.min(100, Math.round((incoming.got / incoming.of) * 100)) : 0
  return <Box sx={{ mb: 1.5, px: 1.5, py: 1.25, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Stack direction="row" alignItems="center" gap={1}>
      <Box sx={{ flexShrink: 0, ml: -0.5 }}><CopyArt mode="copying" scale={0.4} /></Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600} sx={{ textWrap: 'balance' }}>{text}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, textWrap: 'balance' }}>{t('msg_incoming_body')}</Typography>
      </Box>
    </Stack>
    <LinearProgress variant="determinate" value={value} aria-label={text} sx={{ mt: 1, height: 4, borderRadius: 2 }} />
  </Box>
}
