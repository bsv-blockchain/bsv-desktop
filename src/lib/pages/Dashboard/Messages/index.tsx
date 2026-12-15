/**
 * Messages: end-to-end encrypted chats with people over the app's MessageBox server
 * (services/messaging). Nothing goes on chain. Laid out like Slack, in BSV Browser's style:
 *
 * - the rail (Rail.tsx): Direct messages, Threads, one tile per workspace, and "+" to start or
 *   join one. The picked item is remembered per profile, and opening a chat (a notification, a
 *   link) picks the item it lives under;
 * - the list beside it (Sidebar.tsx): the DMs and Requests, or the picked workspace's channels;
 * - the open chat (Thread.tsx), the Threads view (ThreadsView.tsx), or what to do next;
 * - a thread (ThreadPanel.tsx) in a panel on the right that can be closed. On a narrower window
 *   the thread takes the chat's place; on a narrow one the rail and list are one pane and the
 *   chat (or thread) the other.
 *
 * The address keeps what's open, so notifications and other screens can link to it:
 * `?chat=<id>` a chat, `&thread=<message id>` a thread in it, `?view=threads` the Threads view,
 * `?ws=<id>` a workspace, `?to=<identifier>` starts a chat (Contacts' "Message").
 *
 * Sheets: New chat, a DM's details, devices and how long this computer keeps messages (below);
 * workspaces' (WorkspaceSheets.tsx) and channels' (ChannelSheets.tsx). Leaving anything, and
 * archiving a channel, asks first.
 *
 * Faces: other people wear what Contacts gives them, you wear your profile's avatar, a group its
 * first members' (PersonAvatar.tsx). Names come from names.ts; a person's name or face says who
 * they are on hover and opens a popover on click (PersonName.tsx). People who aren't saved get
 * "Add to contacts" (a bar under a DM's header, a request, the details sheet, the members lists),
 * which opens "Name this person" here.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { Box, Button, ButtonBase, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, IconButton, InputAdornment, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Stack, Switch, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { ContactsArt } from '../../../components/art/ContactsArt'
import { MessagesArt } from '../../../components/art/MessagesArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { AddIcon, CheckmarkCircleIcon, CheckmarkDoneOutlineIcon, CheckmarkIcon, ChevronForwardIcon, CloseIcon, EllipsisHorizontalIcon, LaptopOutlineIcon, LinkOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PersonAddOutlineIcon, PhonePortraitOutlineIcon, SearchIcon, SyncOutlineIcon, TimeOutlineIcon, UnlinkOutlineIcon, LockClosedOutlineIcon, PersonOutlineIcon } from '../../../components/icons'
import { ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import { toast } from '../../../utils/toast'
import ContactAvatar from '../Contacts/ContactAvatar'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import { useContacts } from '../Contacts/useContacts'
import { findContact } from '../Contacts/contactsModel'
import { abandonPayInChat, useMessages } from '../../../services/messaging/messagingStore'
import type { ChatSummary, Messenger } from '../../../services/messaging/messenger'
import ConfirmDialog from './ConfirmDialog'
import { ChosenNameHint, NamePrompt, YourNameSheet, askForNameOnce } from './YourName'
import Thread from './Thread'
import ThreadPanel from './ThreadPanel'
import ThreadsView from './ThreadsView'
import Sidebar from './Sidebar'
import Rail, { THREADS } from './Rail'
import { BrowseChannelsSheet, ChannelDetailsSheet, CreateChannelSheet, type DetailsSection } from './ChannelSheets'
import { HashIcon } from './messageIcons'
import { channelName } from '../../../services/messaging/spaces'
import { InvitePeopleSheet, InviteWorkspaceSheet, JoinLinkSheet, StartWorkspaceSheet, WorkspaceSettingsSheet, useDraft } from './WorkspaceSheets'
import { ChatAvatar, PersonAvatar, usePersonFaces, type FaceOf } from './PersonAvatar'
import { EndedState, RemovedState, WorkspaceWaitingState } from './StateScreens'
import { chatTitle, formatWith, usePersonNames, type NameOf } from './names'
import { PersonCardProvider, PersonLabel, PersonTrigger, usePersonCard } from './PersonName'
import { DMS, pickRail, railCounts, railOf, sortChats, workspaceOf } from './messagesModel'
import { friendlyError } from './errors'
import { LinkConfirmHost } from './RichText'

const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/i

/** What leaving asks about: a DM or group chat, a channel or a workspace. */
interface Leaving { id: string; title: string; kind: 'dm' | 'channel' | 'workspace'; /** its only admin, with others in it: asked to hand over first */ soleAdmin?: boolean; /** nobody else in it: deleted, not left */ deleting?: boolean }

/** Channels left from this window (so a channel that ends while open, and wasn't left here, reads as "removed"). */
const leftHere = new Set<string>()

export default function Messages () {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const { messenger, snapshot } = useMessages()
  const nameOf = usePersonNames()
  const faceOf = usePersonFaces()
  const narrow = useMediaQuery('(max-width: 900px)')
  const wide = useMediaQuery('(min-width: 1360px)')
  const [query, setQuery] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [detailsFocus, setDetailsFocus] = useState<'name' | 'add' | undefined>()
  const [devicesOpen, setDevicesOpen] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const [nameOpen, setNameOpen] = useState(false)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  /** A chat, channel or workspace about to be left, until the dialog is answered. */
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  /** A channel about to be archived, until the dialog is answered. */
  const [archiving, setArchiving] = useState<{ id: string; name: string } | null>(null)
  const [sheet, setSheet] = useState<'' | 'start-ws' | 'join-link' | 'ws-settings' | 'invite-ws' | 'invite-link' | 'invite-chat' | 'browse' | 'create-channel'>('')
  const [channelDetails, setChannelDetails] = useState<DetailsSection | null>(null)
  const rowMenu = useRowMenu<string>()

  const params = new URLSearchParams(location.search)
  const selected = params.get('chat') ?? ''
  const threadParent = params.get('thread') ?? ''
  const threadsView = params.get('view') === 'threads'
  /** a message to scroll to (from search) */
  const focusMessage = params.get('msg') ?? ''
  const go = useCallback((search: string) => history.replace(search ? `/dashboard/messages?${search}` : '/dashboard/messages'), [history])
  const select = useCallback((chat: string) => go(chat ? `chat=${chat}` : ''), [go])
  const openThread = useCallback((parent: string) => go(`chat=${selected}&thread=${encodeURIComponent(parent)}`), [go, selected])
  const closeThread = useCallback(() => select(selected), [select, selected])

  const me = snapshot.me?.w ?? ''
  const all = [...snapshot.requests, ...snapshot.chats]
  const found = all.find(c => c.id === selected)
  // An accepted workspace isn't a chat to read: it opens in the sidebar instead.
  const current = found && !(found.kind === 'workspace' && found.state !== 'request') ? found : undefined
  /** The open chat is one you left or turned down (a stale link): say so, rather than an empty pane. */
  const endedMeta = selected && !found ? messenger?.chat(selected) : undefined
  const ended = endedMeta && (endedMeta.state === 'left' || endedMeta.state === 'declined') ? endedMeta.state : undefined
  const removed = ended === 'left' && endedMeta?.x?.kind === 'channel' && endedMeta.removed === true
  const unreadChats = snapshot.chats.filter(c => c.unread > 0)
  const fail = (error: unknown) => toast.error(friendlyError(error))

  // What the rail has picked (Direct messages or a workspace): the open chat's, else the one
  // picked last on this computer (per profile), else Direct messages. Threads is a view, not a pick.
  const storeKey = `messages-rail-v1:${me || 'default'}`
  const [storedRail, setStoredRail] = useState<string | null>(null)
  useEffect(() => {
    try { setStoredRail(localStorage.getItem(storeKey) ?? localStorage.getItem(`messages-workspace-v1:${me || 'default'}`)) } catch { setStoredRail(null) }
  }, [storeKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortChats(snapshot.chats), [snapshot.chats])
  const workspaceIds = useMemo(() => sorted.workspaces.map(w => w.id), [sorted.workspaces])
  const openRail = railOf(current, workspaceIds)
  const rail = pickRail(workspaceIds, storedRail, openRail)
  const ws = rail === DMS ? undefined : sorted.workspaces.find(w => w.id === rail)
  const wsTitle = ws?.x?.name ?? ws?.name ?? ''
  const counts = useMemo(() => railCounts(snapshot.chats, snapshot.requests.length, workspaceIds), [snapshot.chats, snapshot.requests.length, workspaceIds])
  const remember = useCallback((item: string) => {
    setStoredRail(item)
    try { localStorage.setItem(storeKey, item) } catch { /* storage unavailable */ }
  }, [storeKey])
  // A chat opened from elsewhere (a notification, a link, Contacts) picks its rail item, and stays picked after it closes.
  useEffect(() => { if (openRail && openRail !== storedRail) remember(openRail) }, [openRail]) // eslint-disable-line react-hooks/exhaustive-deps
  // The chat last open under each rail item, so going back to an item opens it again (as Slack does).
  const lastChat = useRef(new Map<string, string>())
  useEffect(() => { if (current && openRail) lastChat.current.set(openRail, current.id) }, [current?.id, openRail]) // eslint-disable-line react-hooks/exhaustive-deps
  const pickRailItem = (item: string) => {
    if (item === THREADS) { go('view=threads'); return }
    remember(item)
    if (!threadsView && openRail === item) return
    const last = lastChat.current.get(item)
    const reopen = !narrow && last && railOf(all.find(c => c.id === last), workspaceIds) === item ? last : ''
    select(reopen)
  }
  const pickWs = remember

  // A request from a sheet elsewhere (Contacts' "Message"): /dashboard/messages?to=<key>
  useEffect(() => {
    const to = params.get('to')
    if (!to || !messenger || !IDENTITY_KEY.test(to)) return
    // Started, then left Messages before it was ready: don't pull you back here.
    let alive = true
    void messenger.startChat([to]).then(chat => { if (alive) select(chat) }, error => { if (alive) toast.error(friendlyError(error)) })
    return () => { alive = false }
  }, [location.search, messenger]) // eslint-disable-line react-hooks/exhaustive-deps
  // Back in Messages (shown again, or the window in front again) with no payment come back: a Pay
  // screen opened from a chat was left, so a later payment to that person mustn't post a card here.
  useEffect(() => {
    abandonPayInChat()
    window.addEventListener('focus', abandonPayInChat)
    return () => window.removeEventListener('focus', abandonPayInChat)
  }, [])
  // A workspace named in the address (a notification about it), or an accepted workspace invitation that's open.
  useEffect(() => {
    const named = params.get('ws')
    if (named) { pickWs(named); select('') } else if (found && found.kind === 'workspace' && found.state !== 'request') { pickWs(found.id); select('') }
  }, [location.search, found?.state]) // eslint-disable-line react-hooks/exhaustive-deps

  // One formatter each (as toLocaleTimeString / toLocaleDateString with these options), not one per row.
  const formats = useMemo(() => ({
    time: new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }),
    date: new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }),
  }), [i18n.language])
  const today = new Date().toDateString()
  const when = useCallback((iso: string) => {
    const d = new Date(iso)
    return formatWith(d.toDateString() === today ? formats.time : formats.date, d)
  }, [formats, today])

  /** A row's menu in the sidebar. A request can only be answered; a chat or channel can be read, muted or left. */
  const rowItems = (id: string): RowMenuItem[] => {
    const c = all.find(x => x.id === id)
    if (!c || !messenger) return []
    if (c.state === 'request') return [
      { label: t('msg_accept'), icon: <CheckmarkIcon />, onClick: () => { void messenger.accept(id).catch(fail) } },
      { label: t('msg_decline'), icon: <CloseIcon />, danger: true, onClick: () => { void messenger.decline(id).catch(fail) } },
    ]
    const channel = c.kind === 'channel'
    return [
      ...(c.unread > 0 ? [{ label: t('msg_mark_read'), icon: <CheckmarkDoneOutlineIcon />, onClick: () => { void messenger.markRead(id).catch(fail) } }] : []),
      { label: c.muted ? t('msg_unmute') : t('msg_mute'), icon: c.muted ? <NotificationsOutlineIcon /> : <NotificationsOffOutlineIcon />, onClick: () => { void messenger.setMuted(id, !c.muted).catch(fail) } },
      { label: channel ? t('msg_ch_leave') : t('msg_leave'), icon: <LogOutOutlineIcon />, danger: true, onClick: () => askLeave(c) },
    ]
  }
  const rowChat = all.find(c => c.id === rowMenu.opened?.item)
  const titleOf = (c: ChatSummary) => (c.kind === 'channel' ? `#${c.x?.name ?? c.name ?? ''}` : c.kind === 'workspace' ? (c.x?.name ?? c.name ?? '') : chatTitle(c, nameOf, t('msg_just_you')))
  const askLeave = (c: ChatSummary) => setLeaving({ id: c.id, title: titleOf(c), kind: c.kind, soleAdmin: c.kind === 'workspace' && !!messenger?.soleAdmin(c.id), deleting: c.kind === 'workspace' && !!messenger?.canDeleteWorkspace(c.id) })
  const markAllRead = () => {
    if (!messenger) return
    void Promise.all(unreadChats.map(c => messenger.markRead(c.id))).then(() => toast.success(t('msg_all_read')), fail)
  }
  const check = () => { void messenger?.refresh().then(() => toast.success(t('msg_check_done')), fail) }
  const confirmLeave = async () => {
    if (!leaving || !messenger) return
    // The only admin: to the workspace's settings, where its members can be made admins.
    if (leaving.soleAdmin) { setLeaving(null); setSheet('ws-settings'); return }
    const { id, kind } = leaving
    leftHere.add(id)
    if (leaving.deleting) {
      await messenger.deleteWorkspace(id)
      toast.success(t('msg_ws_deleted', { workspace: leaving.title }))
    } else await messenger.leave(id)
    setLeaving(null)
    setChannelDetails(null)
    setSheet('')
    if (kind === 'workspace') {
      if (current && workspaceOf(current) === id) select('')
      remember(DMS)
    } else if (id === selected) { setDetailsOpen(false); select('') }
  }
  const confirmArchive = async () => {
    if (!archiving || !messenger) return
    await messenger.updateSpace(archiving.id, { archived: true })
    setArchiving(null)
  }
  const archive = (chat: ChatSummary, on: boolean) => {
    if (on) setArchiving({ id: chat.id, name: chat.x?.name ?? chat.name ?? '' })
    else void messenger?.updateSpace(chat.id, { archived: false }).catch(fail)
  }

  // Panes: the sidebar, the main pane (a chat, Threads, or what to do), and the thread.
  const threadOpen = !!threadParent && !!current && current.state !== 'request'
  const mainOpen = !!current || threadsView || !!ended
  const showSidebar = narrow ? !mainOpen && !threadOpen : true
  const showThreadPanel = threadOpen
  const showMain = narrow ? mainOpen && !threadOpen : wide || !threadOpen
  const columns = [showSidebar ? '64px' : null, showSidebar ? (narrow ? 'minmax(0, 1fr)' : '272px') : null, showMain ? 'minmax(0, 1fr)' : null, showThreadPanel ? (showMain ? '380px' : 'minmax(0, 1fr)') : null].filter(Boolean).join(' ')
  const separator = { borderRight: '1px solid', borderColor: (theme: any) => theme.tokens.separator }

  const main = () => {
    if (threadsView && messenger) return <ThreadsView messenger={messenger} nameOf={nameOf} faceOf={faceOf} onBack={narrow ? () => select('') : undefined} onOpen={(chat, parent) => go(`chat=${chat}&thread=${encodeURIComponent(parent)}`)} />
    if (current && messenger) {
      const wsOfChat = sorted.workspaces.find(w => w.id === (current.x?.ws ?? current.space?.ws))
      return <Thread chat={current} messenger={messenger} nameOf={nameOf} faceOf={faceOf} workspaceName={wsOfChat ? (wsOfChat.x?.name ?? wsOfChat.name) : undefined} onBack={narrow ? () => select('') : undefined}
        onDetails={focus => { setDetailsFocus(focus); setDetailsOpen(true) }} onLeave={() => askLeave(current)} onNewChat={() => setNewOpen(true)}
        onOpenThread={openThread} onChannelDetails={section => setChannelDetails(section)} onInvite={() => setSheet('invite-chat')} onArchive={on => archive(current, on)}
        focusMessage={focusMessage} onFocused={() => go(`chat=${current.id}${threadParent ? `&thread=${encodeURIComponent(threadParent)}` : ''}`)} />
    }
    const pane = (child: ReactNode) => <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflowY: 'auto', p: 3 }}><Box sx={{ my: 'auto', display: 'flex', justifyContent: 'center' }}>{child}</Box></Box>
    if (removed) return pane(<RemovedState name={endedMeta?.x?.name ?? endedMeta?.name ?? ''} onBrowse={ws?.state === 'active' ? () => { select(''); setSheet('browse') } : undefined} />)
    if (ended) return pane(<EndedState kind={ended} onNewChat={() => setNewOpen(true)} />)
    if (ws && ws.state !== 'active') {
      const maker = ws.knockedTo ?? ws.createdBy
      return pane(<WorkspaceWaitingState workspace={wsTitle || t('msg_ws_workspaces')} name={nameOf(maker)} approval={ws.knockApproval} onCheck={check}
        you={<PersonAvatar person={me} me={me} size={56} />} them={<PersonAvatar person={maker} me={me} size={56} faceOf={faceOf} />} />)
    }
    // Nothing yet: chat with someone, or start or join a workspace (the sidebar only has quiet rows).
    const noWorkspaces = !sorted.workspaces.length
    return pane(<EmptyState art={<MessagesArt />} title={all.length ? t('msg_pick_title') : t('msg_empty_title')} body={all.length ? t('msg_pick_body') : t('msg_empty_body')}
      action={all.length ? undefined : { label: t('msg_new_chat'), onClick: () => setNewOpen(true) }}
      extra={noWorkspaces && messenger ? <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
        <Button size="small" onClick={() => setSheet('start-ws')} sx={{ borderRadius: 999, px: 1.5, color: 'text.secondary' }}>{t('msg_ws_start')}</Button>
        <Button size="small" onClick={() => setSheet('join-link')} sx={{ borderRadius: 999, px: 1.5, color: 'text.secondary' }}>{t('msg_ws_join_link')}</Button>
      </Stack> : undefined} />)
  }

  return <PersonCardProvider me={me}><Box sx={{ maxWidth: 1640 }}>
    <Stack direction="row" alignItems="flex-start" gap={2} sx={{ mb: 3 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="h1">{t('msg_title')}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>{t('msg_subtitle')}</Typography>
      </Box>
      {/* New chat, then the ellipsis menu, the same height side by side (as on Contacts). */}
      <Stack direction="row" alignItems="stretch" gap={1} sx={{ flexShrink: 0, mt: 1 }}>
      <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewOpen(true)} disabled={!messenger}>{t('msg_new_chat')}</Button>
      <Tooltip title={t('msg_more')}><IconButton onClick={event => setMenu(event.currentTarget)} aria-label={t('msg_more')} aria-haspopup="menu" aria-expanded={!!menu || undefined} aria-controls={menu ? 'msg-more-menu' : undefined} sx={{ height: 'auto', aspectRatio: '1', color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}><EllipsisHorizontalIcon /></IconButton></Tooltip>
      </Stack>
      <Menu id="msg-more-menu" anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }} MenuListProps={{ 'aria-label': t('msg_more') }}>
        <MenuItem disabled={!messenger || !unreadChats.length} onClick={() => { setMenu(null); markAllRead() }}><ListItemIcon><CheckmarkDoneOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_mark_all_read')}</ListItemText></MenuItem>
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); check() }}><ListItemIcon><SyncOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_check_now')}</ListItemText></MenuItem>
        <Divider component="li" role="separator" />
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); setSheet('start-ws') }}><ListItemIcon><AddIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_start')}</ListItemText></MenuItem>
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); setSheet('join-link') }}><ListItemIcon><LinkOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_ws_join_link')}</ListItemText></MenuItem>
        <Divider component="li" role="separator" />
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); setNameOpen(true) }}><ListItemIcon><PersonOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_your_name')}</ListItemText></MenuItem>
        <MenuItem onClick={() => { setMenu(null); setDevicesOpen(true) }}><ListItemIcon><LaptopOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_your_devices')}</ListItemText></MenuItem>
        <MenuItem onClick={() => { setMenu(null); history.push('/dashboard/settings/devices') }}><ListItemIcon><LinkOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_link_device')}</ListItemText></MenuItem>
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); setKeepOpen(true) }}><ListItemIcon><TimeOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_keep_messages')}</ListItemText></MenuItem>
      </Menu>
    </Stack>

    {snapshot.status === 'error' && <Typography color="error" sx={{ mb: 2 }}>{t('msg_error', { message: snapshot.error ?? '' })}</Typography>}
    {snapshot.status === 'removed' && <Typography color="text.secondary" sx={{ mb: 2 }}>{t('msg_device_unlinked')}</Typography>}

    <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden', display: 'grid', gridTemplateColumns: columns || '1fr', height: 'max(520px, calc(100vh - 250px - var(--announcement-height, 0px)))', bgcolor: 'background.paper' }}>
      {showSidebar && <Box sx={{ minHeight: 0, borderRight: '1px solid', borderColor: theme => theme.tokens.separator }}>
        <Rail selected={threadsView ? THREADS : rail} dmsUnread={counts.dms} threadsUnread={snapshot.threadUnread} disabled={!messenger}
          workspaces={sorted.workspaces.map(w => ({ id: w.id, name: w.x?.name ?? w.name ?? '', icon: w.x?.icon, waiting: w.state !== 'active', unread: counts.workspaces.get(w.id) ?? 0 }))}
          onPick={pickRailItem} onStartWorkspace={() => setSheet('start-ws')} onJoinLink={() => setSheet('join-link')} />
      </Box>}
      {showSidebar && <Box sx={{ minHeight: 0, minWidth: 0, ...(narrow ? {} : separator) }}>
        <Sidebar messenger={messenger} snapshot={snapshot} nameOf={nameOf} faceOf={faceOf} query={query} onQuery={setQuery} rail={rail}
          selected={selected} onSelect={select}
          onWorkspaceSettings={() => setSheet('ws-settings')} onInviteWorkspace={() => setSheet('invite-ws')} onInviteLink={() => setSheet('invite-link')}
          onLeaveWorkspace={() => ws && askLeave(ws)} onBrowse={() => setSheet('browse')} onCreateChannel={() => setSheet('create-channel')} onNewChat={() => setNewOpen(true)}
          rowMenu={rowMenu} when={when} />
      </Box>}
      {showMain && <Box id="msg-main" sx={{ minWidth: 0, minHeight: 0, ...(showThreadPanel ? separator : {}) }}>{main()}</Box>}
      {showThreadPanel && current && messenger && <Box sx={{ minWidth: 0, minHeight: 0 }}>
        <ThreadPanel chat={current} parent={threadParent} messenger={messenger} nameOf={nameOf} faceOf={faceOf} onClose={closeThread} back={!showMain} />
      </Box>}
    </Paper>

    {messenger && <NewChatSheet open={newOpen} onClose={() => setNewOpen(false)} messenger={messenger} onStarted={chat => { setNewOpen(false); select(chat) }} />}
    {messenger && current && current.kind !== 'channel' && <ChatDetailsSheet open={detailsOpen} onClose={() => setDetailsOpen(false)} chat={current} messenger={messenger} nameOf={nameOf} faceOf={faceOf} focus={detailsFocus} onLeft={() => { setDetailsOpen(false); select('') }} onConverted={id => remember(id)} />}
    {messenger && <DevicesSheet open={devicesOpen} onClose={() => setDevicesOpen(false)} messenger={messenger} />}
    {messenger && <KeepSheet open={keepOpen} onClose={() => setKeepOpen(false)} messenger={messenger} />}
    {messenger && <YourNameSheet open={nameOpen} onClose={() => setNameOpen(false)} messenger={messenger} />}
    {messenger && <NamePrompt messenger={messenger} />}

    {/* Workspaces and channels */}
    {messenger && <StartWorkspaceSheet open={sheet === 'start-ws'} onClose={() => setSheet('')} messenger={messenger} onStarted={id => {
      setSheet(''); pickWs(id); select(''); askForNameOnce(messenger)
      // #general is made with the workspace; it's in the list a moment later.
      setTimeout(() => { const general = messenger.channelsOf(id)[0]; if (general) select(general.id) }, 120)
    }} />}
    {messenger && <JoinLinkSheet open={sheet === 'join-link'} onClose={() => setSheet('')} messenger={messenger}
      onJoined={id => { setSheet(''); pickWs(id); select(''); askForNameOnce(messenger) }} onOpenChannel={(chat, id) => { setSheet(''); pickWs(id); select(chat); askForNameOnce(messenger) }} />}
    {messenger && ws && <WorkspaceSettingsSheet open={sheet === 'ws-settings'} onClose={() => setSheet('')} messenger={messenger} ws={ws} me={me} nameOf={nameOf} faceOf={faceOf}
      onInvite={() => setSheet('invite-ws')} onInviteLink={() => setSheet('invite-link')} onLeave={() => askLeave(ws)} />}
    {messenger && ws && <InviteWorkspaceSheet open={sheet === 'invite-ws' || sheet === 'invite-link'} onClose={() => setSheet('')} messenger={messenger} ws={ws} me={me} faceOf={faceOf} tab={sheet === 'invite-link' ? 'link' : 'people'} />}
    {messenger && current && <InvitePeopleSheet open={sheet === 'invite-chat'} onClose={() => setSheet('')} messenger={messenger} chat={current}
      nearby={current.kind === 'channel' ? sorted.workspaces.find(w => w.id === workspaceOf(current))?.persons.filter(p => p !== me) : undefined} />}
    {messenger && ws && <BrowseChannelsSheet open={sheet === 'browse'} onClose={() => setSheet('')} messenger={messenger} ws={ws.id} workspace={wsTitle}
      onOpen={chat => { setSheet(''); select(chat) }} onCreate={() => setSheet('create-channel')} />}
    {messenger && ws && <CreateChannelSheet open={sheet === 'create-channel'} onClose={() => setSheet('')} messenger={messenger} ws={ws.id} people={ws.persons.filter(p => p !== me)} onCreated={chat => { setSheet(''); select(chat) }} />}
    {messenger && current?.kind === 'channel' && <ChannelDetailsSheet open={!!channelDetails} onClose={() => setChannelDetails(null)} chat={current} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf}
      section={channelDetails ?? 'about'} isDefault={!!sorted.workspaces.find(w => w.id === workspaceOf(current))?.x?.defaults?.includes(current.id)} onInvite={() => { setChannelDetails(null); setSheet('invite-chat') }} onLeave={() => askLeave(current)} />}

    <RowMenu menu={rowMenu} label={t('msg_chat_actions', { name: rowChat ? titleOf(rowChat) : '' })} items={rowItems} />
    <ConfirmDialog open={!!leaving} onClose={() => setLeaving(null)} onConfirm={confirmLeave}
      title={leaving?.soleAdmin ? t('msg_ws_sole_admin_title') : leaving?.deleting ? t('msg_ws_delete_title', { workspace: leaving.title }) : leaving?.kind === 'workspace' ? t('msg_ws_leave_title', { workspace: leaving.title }) : t('msg_leave_title', { name: leaving?.title ?? '' })}
      body={leaving?.soleAdmin ? t('msg_ws_sole_admin_body', { workspace: leaving.title }) : leaving?.deleting ? t('msg_ws_delete_body') : leaving?.kind === 'workspace' ? t('msg_ws_leave_body') : leaving?.kind === 'channel' ? t('msg_ch_leave_body') : t('msg_leave_confirm')}
      action={leaving?.soleAdmin ? t('msg_ws_sole_admin_action') : leaving?.deleting ? t('msg_ws_delete') : leaving?.kind === 'workspace' ? t('msg_ws_leave') : leaving?.kind === 'channel' ? t('msg_ch_leave') : t('msg_leave')} safe={!!leaving?.soleAdmin} />
    <ConfirmDialog open={!!archiving} onClose={() => setArchiving(null)} onConfirm={confirmArchive}
      title={t('msg_ch_archive_title', { name: archiving?.name ?? '' })} body={t('msg_ch_archive_body')} action={t('msg_ch_archive')} />
    {/* A link chosen in any message asks here first. */}
    <LinkConfirmHost />
  </Box></PersonCardProvider>
}

// ── New chat ─────────────────────────────────────────────────────────────────

function NewChatSheet ({ open, onClose, messenger, onStarted }: { open: boolean; onClose: () => void; messenger: Messenger; onStarted: (chat: string) => void }) {
  const { t } = useTranslation()
  const { contacts } = useContacts()
  const nameOf = usePersonNames()
  const [picked, setPicked] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [groupName, setGroupName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setPicked([]); setSearch(''); setGroupName('') } }, [open])
  const people = useMemo(() => contacts.filter(c => c.kind === 'identity'), [contacts])
  const q = search.trim().toLowerCase()
  const pasted = IDENTITY_KEY.test(search.trim()) ? search.trim().toLowerCase() : ''
  const shown = people.filter(c => !q || (c.name ?? '').toLowerCase().includes(q) || c.recipient.toLowerCase().includes(q))
  /** A pasted identifier that isn't one of the people listed: it gets its own row, already ticked. */
  const pastedRow = pasted && !shown.some(c => c.recipient.toLowerCase() === pasted) ? pasted : ''
  const toggle = (key: string) => setPicked(list => (list.includes(key) ? list.filter(k => k !== key) : [...list, key]))
  const start = async () => {
    const persons = [...new Set([...picked, ...(pasted && !picked.includes(pasted) ? [pasted] : [])])]
    if (!persons.length) return
    setBusy(true)
    try { onStarted(await messenger.startChat(persons, persons.length > 1 ? groupName : undefined)) } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  const count = picked.length + (pasted && !picked.includes(pasted) ? 1 : 0)
  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('msg_new_chat')} description={t('msg_new_chat_body')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={!count || busy} onClick={() => void start()}>{count > 1 ? t('msg_start_group') : t('msg_start_chat')}</Button>}>
    <TextField size="small" fullWidth autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder={t('msg_new_chat_search')} inputProps={{ 'aria-label': t('msg_new_chat_search') }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
      sx={{ mb: 1.5, '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }} />
    {count > 1 && <TextField size="small" fullWidth value={groupName} onChange={event => setGroupName(event.target.value)} label={t('msg_group_name')} inputProps={{ maxLength: 80 }} sx={{ mb: 1.5 }} />}
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {pastedRow && <Box component="li" sx={{ listStyle: 'none' }}>
        <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 1, py: 0.75, borderRadius: 2 }}>
          <ContactAvatar contact={{ name: '', recipient: pastedRow, kind: 'identity' }} size={32} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <PersonLabel person={pastedRow} nameOf={nameOf} variant="body2" fontWeight={600} />
            <Typography variant="caption" color="text.secondary">{t('msg_new_chat_pasted_row')}</Typography>
          </Box>
          <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 24, color: 'text.primary', mr: 1 }} />
        </Stack>
      </Box>}
      {shown.map(c => <Box component="li" key={c.recipient} sx={{ listStyle: 'none' }}>
        <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.75, borderRadius: 2, cursor: 'pointer', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
          <ContactAvatar contact={c} size={32} />
          <PersonLabel person={c.recipient} nameOf={nameOf} variant="body2" fontWeight={600} sx={{ flex: 1 }} />
          <Checkbox checked={picked.includes(c.recipient)} onChange={() => toggle(c.recipient)} inputProps={{ 'aria-label': nameOf(c.recipient) }} />
        </Box>
      </Box>)}
      {!shown.length && !pasted && (people.length
        ? <EmptyState compact art={<NoMatchArt scale={0.55} />} title={t('msg_new_chat_no_match')} />
        : <EmptyState compact art={<ContactsArt scale={0.55} />} title={t('msg_new_chat_none_title')} body={t('msg_invite_none_body')} />)}
    </Box>
  </BottomSheet>
}

// ── Chat details ─────────────────────────────────────────────────────────────

function ChatDetailsSheet ({ open, onClose, chat, messenger, nameOf, faceOf, focus, onLeft, onConverted }: { open: boolean; onClose: () => void; chat: ChatSummary; messenger: Messenger; nameOf: NameOf; faceOf: FaceOf; focus?: 'name' | 'add'; onLeft: () => void; onConverted: (ws: string) => void }) {
  const { t } = useTranslation()
  const history = useHistory()
  const card = usePersonCard()
  const { contacts } = useContacts()
  const name = useDraft(chat.name ?? '', [open, chat.id])
  const [adding, setAdding] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  useEffect(() => { if (open) { setAdding(focus === 'add'); setConfirmLeave(false) } }, [open, chat.id, focus])
  const me = messenger.getSnapshot().me?.w ?? ''
  const group = chat.others.length > 1 || !!chat.name
  const devicesLabel = (person: string) => { const n = messenger.devicesOf(person).length; return n > 1 ? t('msg_devices_count', { count: n }) : '' }
  const candidates = contacts.filter(c => c.kind === 'identity' && !chat.persons.includes(c.recipient))
  // Only a name typed here is saved, so someone else's rename made meanwhile stays.
  const saveName = () => {
    const typed = name.edited() && name.text.trim() !== (chat.name ?? '')
    name.saved()
    if (typed) void messenger.rename(chat.id, name.text).catch(error => toast.error(friendlyError(error)))
  }
  return <BottomSheet open={open} onClose={() => { saveName(); onClose() }} title={chatTitle(chat, nameOf, t('msg_just_you'))} icon={<ChatAvatar others={chat.others} group={group} me={me} size={32} faceOf={faceOf} />} width="xs">
    {group && <TextField size="small" fullWidth label={t('msg_group_name')} value={name.text} onChange={event => name.change(event.target.value)} onBlur={saveName} autoFocus={focus === 'name'} inputProps={{ maxLength: 80 }} sx={{ mb: 2 }} />}
    <Typography variant="overline" color="text.secondary" component="h3">{t('msg_people_count', { count: chat.persons.length })}</Typography>
    <Box component="ul" sx={{ m: 0, p: 0, mb: 1 }}>
      {chat.persons.map(person => <Box component="li" key={person} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 0.75 }}>
        {person === me ? <PersonAvatar person={person} me={me} size={32} faceOf={faceOf} /> : <PersonTrigger person={person} nameOf={nameOf} focusable={false}><PersonAvatar person={person} me={me} size={32} faceOf={faceOf} /></PersonTrigger>}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box><PersonLabel person={person} self={person === me} nameOf={nameOf} interactive variant="body2" fontWeight={600} /></Box>
          {person !== me && <ChosenNameHint person={person} />}
          {devicesLabel(person) && <Typography variant="caption" color="text.secondary">{devicesLabel(person)}</Typography>}
        </Box>
        {person !== me && !findContact(contacts, person) && <Tooltip title={t('msg_add_contact')}>
          <IconButton size="small" aria-label={t('msg_add_contact_name', { name: nameOf(person) })} onClick={() => card?.name(person)} sx={{ color: 'text.secondary' }}><PersonAddOutlineIcon fontSize="small" /></IconButton>
        </Tooltip>}
        {person !== me && <Button size="small" startIcon={<ArrowDownLeftIcon fontSize="small" />} onClick={() => { onClose(); history.push(`/dashboard/payments?tab=receive&from=${encodeURIComponent(person)}`) }} sx={{ borderRadius: 999, color: 'text.secondary' }}>{t('msg_request')}</Button>}
      </Box>)}
    </Box>
    {chat.state === 'active' && (adding
      ? <Box sx={{ mb: 2 }}>
          {candidates.length ? candidates.map(c => <Stack key={c.recipient} direction="row" alignItems="center" gap={1.5} sx={{ py: 0.5 }}>
            <ContactAvatar contact={c} size={28} />
            <PersonLabel person={c.recipient} nameOf={nameOf} variant="body2" sx={{ flex: 1 }} />
            <Button size="small" onClick={() => { void messenger.addPeople(chat.id, [c.recipient]).then(() => toast.success(t('msg_added', { name: nameOf(c.recipient) })), error => toast.error(friendlyError(error))) }}>{t('msg_add')}</Button>
          </Stack>) : <EmptyState compact art={<ContactsArt scale={0.5} />} title={t('msg_no_more_contacts')} />}
        </Box>
      : <Button startIcon={<AddIcon />} onClick={() => setAdding(true)} sx={{ mb: 2, borderRadius: 999 }}>{t('msg_add_people')}</Button>)}
    {group && chat.state === 'active' && chat.createdBy === me && !chat.x && <ConvertToChannel chat={chat} messenger={messenger} onConverted={ws => { onClose(); onConverted(ws) }} />}
    <Stack direction="row" alignItems="center" sx={{ py: 1, borderTop: '1px solid', borderColor: theme => theme.tokens.separator }}>
      <Box sx={{ flex: 1 }}>
        <Typography variant="body2" fontWeight={600} id="msg-mute-title">{t('msg_mute')}</Typography>
        <Typography variant="caption" color="text.secondary" id="msg-mute-hint">{t('msg_mute_hint')}</Typography>
      </Box>
      <Switch checked={!!chat.muted} onChange={event => { void messenger.setMuted(chat.id, event.target.checked).catch(error => toast.error(friendlyError(error))) }} inputProps={{ 'aria-labelledby': 'msg-mute-title', 'aria-describedby': 'msg-mute-hint' }} />
    </Stack>
    <Box sx={{ pt: 2 }}>
      {confirmLeave
        ? <Stack gap={1}>
            <Typography variant="body2" color="text.secondary">{t('msg_leave_confirm')}</Typography>
            <Stack direction="row" gap={1}>
              <Button fullWidth onClick={() => setConfirmLeave(false)} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
              <Button fullWidth color="error" variant="contained" onClick={() => { void messenger.leave(chat.id).then(onLeft, error => toast.error(friendlyError(error))) }} sx={{ borderRadius: '14px' }}>{t('msg_leave')}</Button>
            </Stack>
          </Stack>
        : <Button color="error" startIcon={<LogOutOutlineIcon />} onClick={() => setConfirmLeave(true)} sx={{ borderRadius: 999 }}>{t('msg_leave')}</Button>}
    </Box>
  </BottomSheet>
}

/**
 * A group chat you started, turned into a private channel of one of your workspaces: everyone
 * in it comes along, with its history.
 */
function ConvertToChannel ({ chat, messenger, onConverted }: { chat: ChatSummary; messenger: Messenger; onConverted: (ws: string) => void }) {
  const { t } = useTranslation()
  const { snapshot } = useMessages()
  const workspaces = snapshot.chats.filter(c => c.kind === 'workspace' && c.state === 'active')
  const [open, setOpen] = useState(false)
  const [ws, setWs] = useState('')
  const [name, setName] = useState(channelName(chat.name ?? ''))
  const [busy, setBusy] = useState(false)
  useEffect(() => { setOpen(false); setName(channelName(chat.name ?? '')) }, [chat.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!workspaces.length) return null
  const target = ws || workspaces[0].id
  const clean = channelName(name)
  const convert = async () => {
    setBusy(true)
    try {
      await messenger.convertToChannel(chat.id, target, clean)
      toast.success(t('msg_convert_done', { name: clean }))
      onConverted(target)
    } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  if (!open) return <Button startIcon={<HashIcon />} onClick={() => setOpen(true)} sx={{ mb: 2, ml: 1, borderRadius: 999 }}>{t('msg_convert')}</Button>
  return <Box sx={{ mb: 2, p: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Typography variant="body2" fontWeight={600}>{t('msg_convert')}</Typography>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1.5 }}>{t('msg_convert_body')}</Typography>
    <TextField select fullWidth size="small" label={t('msg_convert_ws')} value={target} onChange={event => setWs(event.target.value)} sx={{ mb: 1.5 }}>
      {workspaces.map(w => <MenuItem key={w.id} value={w.id}>{w.x?.name ?? w.name}</MenuItem>)}
    </TextField>
    <TextField fullWidth size="small" label={t('msg_ch_name')} value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: 80, spellCheck: false }}
      InputProps={{ startAdornment: <InputAdornment position="start"><LockClosedOutlineIcon fontSize="small" /></InputAdornment> }}
      helperText={<Box component="span" aria-live="polite">{clean ? `#${clean}` : ' '}</Box>} />
    <Stack direction="row" gap={1} sx={{ mt: 0.5 }}>
      <Button fullWidth disabled={busy} onClick={() => setOpen(false)} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button fullWidth variant="contained" disabled={busy || !clean} onClick={() => void convert()} sx={{ borderRadius: '14px' }}>{t('msg_convert_action')}</Button>
    </Stack>
  </Box>
}

// ── Your devices ─────────────────────────────────────────────────────────────

/** How long this computer keeps messages: the choices, longest first (null: forever). */
const KEEP_CHOICES: (number | null)[] = [null, 365, 30]
const keptLonger = (a: number | null, b: number | null) => (a ?? Infinity) > (b ?? Infinity)
const isPhone = (label: string) => /phone|ipad|android|pixel|galaxy|mobile/i.test(label)

/** How long this computer keeps messages. Shortening removes older ones, so it asks first. */
function KeepMessages ({ messenger, open, inSheet = false }: { messenger: Messenger; open: boolean; inSheet?: boolean }) {
  const { t } = useTranslation()
  const { snapshot } = useMessages()
  const [busy, setBusy] = useState(false)
  /** A shorter time picked, waiting for "remove older messages" to be confirmed. */
  const [shorter, setShorter] = useState<number | null | undefined>(undefined)
  useEffect(() => { if (open) setShorter(undefined) }, [open])
  const keep = async (days: number | null) => {
    setShorter(undefined)
    setBusy(true)
    try { await messenger.setRetention(days) } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  const choose = (days: number | null) => {
    if (days === snapshot.retentionDays) { setShorter(undefined); return }
    if (keptLonger(snapshot.retentionDays, days)) setShorter(days)
    else void keep(days)
  }
  // A time set elsewhere (another app version) still shows as itself.
  const choices = KEEP_CHOICES.includes(snapshot.retentionDays) ? KEEP_CHOICES : [...KEEP_CHOICES, snapshot.retentionDays]
  return <Box>
    <Stack direction="row" alignItems="center" gap={2}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600} id="msg-keep-title" sx={inSheet ? visuallyHidden : undefined}>{t('msg_keep_messages')}</Typography>
        <Typography variant="caption" color="text.secondary" id="msg-keep-hint" sx={inSheet ? { fontSize: '0.875rem' } : undefined}>{t('msg_keep_hint')}</Typography>
      </Box>
      <TextField select size="small" value={String(shorter !== undefined ? shorter : snapshot.retentionDays)} disabled={busy}
        onChange={event => choose(event.target.value === 'null' ? null : Number(event.target.value))}
        SelectProps={{ inputProps: { 'aria-labelledby': 'msg-keep-title', 'aria-describedby': 'msg-keep-hint' } }} sx={{ minWidth: 130 }}>
        {choices.map(days => <MenuItem key={String(days)} value={String(days)}>{days === null ? t('msg_keep_forever') : days === 365 ? t('msg_keep_year') : days === 30 ? t('msg_keep_30_days') : t('msg_keep_days', { count: days })}</MenuItem>)}
      </TextField>
    </Stack>
    {shorter !== undefined && <Stack gap={1} sx={{ mt: 1.5 }} role="alert">
      <Typography variant="body2" color="text.secondary">{t('msg_keep_confirm')}</Typography>
      <Stack direction="row" gap={1}>
        <Button fullWidth onClick={() => setShorter(undefined)} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
        <Button fullWidth color="error" variant="contained" disabled={busy} onClick={() => void keep(shorter)} sx={{ borderRadius: '14px' }}>{t('msg_keep_confirm_action')}</Button>
      </Stack>
    </Stack>}
  </Box>
}

function KeepSheet ({ open, onClose, messenger }: { open: boolean; onClose: () => void; messenger: Messenger }) {
  const { t } = useTranslation()
  return <BottomSheet open={open} onClose={onClose} title={t('msg_keep_messages')} width="xs">
    <KeepMessages messenger={messenger} open={open} inSheet />
  </BottomSheet>
}

function DevicesSheet ({ open, onClose, messenger }: { open: boolean; onClose: () => void; messenger: Messenger }) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { snapshot } = useMessages()
  const [busy, setBusy] = useState(false)
  /** A device about to be unlinked, until the dialog is answered. */
  const [unlinking, setUnlinking] = useState<{ d: string; label: string } | null>(null)
  const me = snapshot.me?.d
  const linkDevice = () => { onClose(); history.push('/dashboard/settings/devices') }
  const confirmUnlink = async () => {
    if (!unlinking) return
    await messenger.removeDevice(unlinking.d)
    toast.success(t('msg_unlinked', { name: unlinking.label }))
    setUnlinking(null)
  }
  const look = async () => {
    setBusy(true)
    try { await messenger.linkDevices(); toast.success(t('msg_devices_checked')) } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  const linkedFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }), [i18n.language])
  // This one first.
  const devices = [...snapshot.devices].sort((a, b) => Number(b.d === me) - Number(a.d === me))
  return <BottomSheet open={open} onClose={onClose} title={t('msg_your_devices')} description={t('msg_your_devices_body')} width="xs"
    actions={<Button fullWidth size="large" disabled={busy} startIcon={<SyncOutlineIcon />} onClick={() => void look()} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('msg_find_devices')}</Button>}>
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {devices.map(device => <Box component="li" key={device.d} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 1 }}>
        <Box aria-hidden sx={{ position: 'relative', width: 40, height: 40, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: theme => device.d === me ? theme.palette.text.primary : theme.tokens.fillSecondary, color: device.d === me ? 'background.default' : 'text.primary' }}>
          {isPhone(device.label) ? <PhonePortraitOutlineIcon sx={{ fontSize: 20 }} /> : <LaptopOutlineIcon sx={{ fontSize: 20 }} />}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" alignItems="center" gap={0.75} flexWrap="wrap">
            <Typography variant="body2" fontWeight={600}>{device.label}</Typography>
            {device.d === me && <Box component="span" sx={{ px: 0.875, py: 0.125, borderRadius: 999, fontSize: 11, fontWeight: 700, lineHeight: 1.5, bgcolor: theme => theme.tokens.fillSecondary }}>{t('msg_this_device')}</Box>}
          </Stack>
          <Typography variant="caption" color="text.secondary">{t('msg_linked_on', { date: formatWith(linkedFormat, new Date(device.at)) })}</Typography>
        </Box>
        {device.d !== me && <Tooltip title={t('msg_unlink')}><IconButton aria-label={t('msg_unlink_device', { name: device.label })} onClick={() => setUnlinking({ d: device.d, label: device.label })}><UnlinkOutlineIcon /></IconButton></Tooltip>}
      </Box>)}
    </Box>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1, textWrap: 'pretty' }}>{t('msg_devices_note')}</Typography>

    {/* Link another device: Copy to phone / Copy to computer in Settings brings the chats along. */}
    <ButtonBase onClick={linkDevice} sx={{ mt: 2, width: '100%', display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.5, borderRadius: 3, textAlign: 'left', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, '&.Mui-focusVisible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600}>{t('msg_link_device')}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap title={t('msg_link_device_hint')} sx={{ display: 'block' }}>{t('msg_link_device_hint')}</Typography>
      </Box>
      <ChevronForwardIcon aria-hidden sx={{ fontSize: 18, color: 'text.secondary' }} />
    </ButtonBase>

    <Box sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: theme => theme.tokens.separator }}>
      <KeepMessages messenger={messenger} open={open} />
    </Box>
    <ConfirmDialog open={!!unlinking} onClose={() => setUnlinking(null)} onConfirm={confirmUnlink}
      title={t('msg_unlink_title', { name: unlinking?.label ?? '' })} body={t('msg_unlink_body')} action={t('msg_unlink')} />
  </BottomSheet>
}
