/**
 * Messages: end-to-end encrypted chats with people, one to one or in groups, over the app's
 * MessageBox server (services/messaging). Nothing goes on chain.
 *
 * Two panes: the conversations (requests from people who aren't contacts first, under their own
 * heading; then chats, latest first) and the open one (Thread.tsx). On a narrow window, one at a
 * time. New chat picks people from Contacts (or a pasted identity key); several make a group.
 * The details sheet renames a group, lists the people (one entry each, with their devices),
 * adds people, mutes, requests money, and leaves. The ⋯ menu marks everything read, checks for
 * messages, and opens this profile's devices (with how to link another) and how long this
 * computer keeps messages. Each chat in the list has its own menu (⋯ on hover, or right-click):
 * mark as read, mute, leave. Leaving always asks first.
 *
 * Faces: other people wear what Contacts gives them, you wear your profile's avatar, a group its
 * first members' (PersonAvatar.tsx). While history arrives from another of your devices, a card
 * at the top of the list says so, with how far along it is. People who aren't saved get "Add to
 * contacts" (in the thread header, a request and the details sheet), which opens Contacts' Add
 * sheet filled in.
 */
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { Box, Button, ButtonBase, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, IconButton, InputAdornment, LinearProgress, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Stack, Switch, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { CopyArt } from '../../../components/art/CopyArt'
import { MessagesArt } from '../../../components/art/MessagesArt'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { AddIcon, CheckmarkCircleIcon, CheckmarkDoneOutlineIcon, CheckmarkIcon, ChevronForwardIcon, CloseIcon, EllipsisHorizontalIcon, LaptopOutlineIcon, LinkOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PersonAddOutlineIcon, PhonePortraitOutlineIcon, SearchIcon, SyncOutlineIcon, TimeOutlineIcon, UnlinkOutlineIcon } from '../../../components/icons'
import { ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import { toast } from '../../../utils/toast'
import ContactAvatar from '../Contacts/ContactAvatar'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import { useContacts } from '../Contacts/useContacts'
import { findContact } from '../Contacts/contactsModel'
import { useMessages } from '../../../services/messaging/messagingStore'
import type { ChatSummary, Messenger } from '../../../services/messaging/messenger'
import Thread from './Thread'
import { ChatAvatar, PersonAvatar, usePersonFaces, type FaceOf } from './PersonAvatar'
import { EndedState } from './StateScreens'
import { addContactPath, chatTitle, formatWith, shortKey, usePersonNames, waitingForOtherDevice } from './names'

const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/i

export default function Messages () {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const { messenger, snapshot } = useMessages()
  const nameOf = usePersonNames()
  const faceOf = usePersonFaces()
  const narrow = useMediaQuery('(max-width: 900px)')
  const [query, setQuery] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [detailsFocus, setDetailsFocus] = useState<'name' | 'add' | undefined>()
  const [devicesOpen, setDevicesOpen] = useState(false)
  const [keepOpen, setKeepOpen] = useState(false)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  /** A chat about to be left, until the dialog is answered. */
  const [leaving, setLeaving] = useState<{ id: string; title: string } | null>(null)
  const rowMenu = useRowMenu<string>()

  const selected = new URLSearchParams(location.search).get('chat') ?? ''
  const select = useCallback((chat: string) => history.replace(chat ? `/dashboard/messages?chat=${chat}` : '/dashboard/messages'), [history])
  const all = [...snapshot.requests, ...snapshot.chats]
  const current = all.find(c => c.id === selected)
  /** The open chat is one you left or turned down (a stale link): say so, rather than an empty pane. */
  const endedMeta = selected && !current ? messenger?.chat(selected) : undefined
  const ended = endedMeta && (endedMeta.state === 'left' || endedMeta.state === 'declined') ? endedMeta.state : undefined
  const me = snapshot.me?.w ?? ''
  const unreadChats = snapshot.chats.filter(c => c.unread > 0)
  const fail = (error: unknown) => toast.error((error as Error).message)

  // A request from a sheet elsewhere (Contacts' "Message"): /dashboard/messages?to=<key>
  useEffect(() => {
    const to = new URLSearchParams(location.search).get('to')
    if (!to || !messenger || !IDENTITY_KEY.test(to)) return
    void messenger.startChat([to]).then(select).catch(error => toast.error((error as Error).message))
  }, [location.search, messenger]) // eslint-disable-line react-hooks/exhaustive-deps

  const filter = (list: ChatSummary[]) => {
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(c => chatTitle(c, nameOf, t('msg_just_you')).toLowerCase().includes(q) || (c.last?.body ?? '').toLowerCase().includes(q))
  }
  const requests = filter(snapshot.requests)
  const chats = filter(snapshot.chats)
  // One formatter each (as toLocaleTimeString / toLocaleDateString with these options), not one per row.
  const formats = useMemo(() => ({
    time: new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }),
    date: new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }),
  }), [i18n.language])
  const today = new Date().toDateString()
  const when = (iso: string) => {
    const d = new Date(iso)
    return formatWith(d.toDateString() === today ? formats.time : formats.date, d)
  }
  // No chats yet (and none loading): on a wide window the empty list column only repeats the empty state, so the right pane takes the whole card.
  const noChats = !!messenger && all.length === 0
  const showList = narrow ? !current : !noChats
  const showThread = narrow ? !!current : true

  // The row's text is worked out here; the row itself (ChatRow) renders again only when it changes.
  const row = (c: ChatSummary) => {
    const title = chatTitle(c, nameOf, t('msg_just_you'))
    const group = c.others.length > 1 || !!c.name
    const preview = c.state === 'request' ? t('msg_request_preview')
      : waitingForOtherDevice(c, snapshot.me?.d) && !c.last ? t('msg_waiting_other_device')
      : (c.state === 'waiting' && !waitingForOtherDevice(c, snapshot.me?.d)) || c.state === 'joining' ? t('msg_waiting_preview')
      : c.last ? `${c.last.own ? `${t('msg_you')}: ` : group ? `${nameOf(c.last.person)}: ` : ''}${c.last.kind === 'payment' ? t('msg_payment_preview') : c.last.body}` : t('msg_no_messages_preview')
    return <ChatRow key={c.id} id={c.id} title={title} group={group} members={c.others.slice(0, 3).join(',')} me={me} faceOf={faceOf} preview={preview} time={when(c.lastAt)}
      unread={c.unread} muted={!!c.muted} active={c.id === selected} menuOpen={rowMenu.opened?.item === c.id} onSelect={select} rowProps={rowMenu.rowProps} openMenu={rowMenu.openFrom} />
  }

  /** A chat's menu in the list. A request can only be answered; a chat can be read, muted or left. */
  const rowItems = (id: string): RowMenuItem[] => {
    const c = all.find(x => x.id === id)
    if (!c || !messenger) return []
    if (c.state === 'request') return [
      { label: t('msg_accept'), icon: <CheckmarkIcon />, onClick: () => { void messenger.accept(id).catch(fail) } },
      { label: t('msg_decline'), icon: <CloseIcon />, danger: true, onClick: () => { void messenger.decline(id).catch(fail) } },
    ]
    return [
      ...(c.unread > 0 ? [{ label: t('msg_mark_read'), icon: <CheckmarkDoneOutlineIcon />, onClick: () => { void messenger.markRead(id).catch(fail) } }] : []),
      { label: c.muted ? t('msg_unmute') : t('msg_mute'), icon: c.muted ? <NotificationsOutlineIcon /> : <NotificationsOffOutlineIcon />, onClick: () => { void messenger.setMuted(id, !c.muted).catch(fail) } },
      { label: t('msg_leave'), icon: <LogOutOutlineIcon />, danger: true, onClick: () => setLeaving({ id, title: chatTitle(c, nameOf, t('msg_just_you')) }) },
    ]
  }
  const rowChat = all.find(c => c.id === rowMenu.opened?.item)
  const markAllRead = () => {
    if (!messenger) return
    void Promise.all(unreadChats.map(c => messenger.markRead(c.id))).then(() => toast.success(t('msg_all_read')), fail)
  }
  const check = () => { void messenger?.refresh().then(() => toast.success(t('msg_check_done')), fail) }
  const confirmLeave = async () => {
    if (!leaving || !messenger) return
    const { id } = leaving
    await messenger.leave(id)
    setLeaving(null)
    if (id === selected) { setDetailsOpen(false); select('') }
  }

  return <Box sx={{ maxWidth: 1180 }}>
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
        <MenuItem onClick={() => { setMenu(null); setDevicesOpen(true) }}><ListItemIcon><LaptopOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_your_devices')}</ListItemText></MenuItem>
        <MenuItem onClick={() => { setMenu(null); history.push('/dashboard/settings/devices') }}><ListItemIcon><LinkOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_link_device')}</ListItemText></MenuItem>
        <MenuItem disabled={!messenger} onClick={() => { setMenu(null); setKeepOpen(true) }}><ListItemIcon><TimeOutlineIcon fontSize="small" /></ListItemIcon><ListItemText>{t('msg_keep_messages')}</ListItemText></MenuItem>
      </Menu>
    </Stack>

    {snapshot.status === 'error' && <Typography color="error" sx={{ mb: 2 }}>{t('msg_error', { message: snapshot.error ?? '' })}</Typography>}
    {snapshot.status === 'removed' && <Typography color="text.secondary" sx={{ mb: 2 }}>{t('msg_device_unlinked')}</Typography>}

    <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden', display: 'grid', gridTemplateColumns: narrow || !showList ? '1fr' : '320px 1fr', height: 'max(480px, calc(100vh - 250px - var(--announcement-height, 0px)))', bgcolor: 'background.paper' }}>
      {showList && <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, borderRight: narrow ? 'none' : '1px solid', borderColor: theme => theme.tokens.separator }}>
        <Box sx={{ p: 1.5 }}>
          <TextField size="small" fullWidth value={query} onChange={event => setQuery(event.target.value)} placeholder={t('msg_search')} inputProps={{ 'aria-label': t('msg_search') }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }} />
        </Box>
        {/* History coming from another of your devices: how far along. */}
        <Box aria-live="polite" sx={{ px: 1.5 }}>
          {snapshot.incoming && <IncomingCard incoming={snapshot.incoming} />}
        </Box>
        <Box sx={{ flex: 1, overflowY: 'auto', px: 1, pb: 1.5 }}>
          {snapshot.status === 'starting' && !messenger
            ? <SkeletonRegion label={t('msg_loading')}><SkeletonList count={5} icon /></SkeletonRegion>
            : <>
              {requests.length > 0 && <>
                <Typography variant="caption" color="text.secondary" fontWeight={700} component="h2" sx={{ px: 1.5, pt: 1, pb: 0.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t('msg_requests', { count: requests.length })}</Typography>
                <Box component="ul" sx={{ m: 0, p: 0 }}>{requests.map(row)}</Box>
              </>}
              {requests.length > 0 && chats.length > 0 && <Typography variant="caption" color="text.secondary" fontWeight={700} component="h2" sx={{ px: 1.5, pt: 1.5, pb: 0.5, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{t('msg_chats')}</Typography>}
              <Box component="ul" sx={{ m: 0, p: 0 }}>{chats.map(row)}</Box>
              {!requests.length && !chats.length && (query
                ? <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', mt: 4 }}>{t('msg_no_match')}</Typography>
                : narrow
                  ? <EmptyState compact art={<MessagesArt scale={0.8} />} title={t('msg_empty_title')} body={t('msg_empty_body')} action={{ label: t('msg_new_chat'), onClick: () => setNewOpen(true) }} />
                  : <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', mt: 4, px: 2, textWrap: 'balance' }}>{t('msg_list_empty')}</Typography>)}
            </>}
        </Box>
      </Box>}
      {showThread && <Box sx={{ minWidth: 0, minHeight: 0 }}>
        {current && messenger
          ? <Thread chat={current} messenger={messenger} nameOf={nameOf} faceOf={faceOf} onBack={narrow ? () => select('') : undefined}
              onDetails={focus => { setDetailsFocus(focus); setDetailsOpen(true) }} onLeave={() => setLeaving({ id: current.id, title: chatTitle(current, nameOf, t('msg_just_you')) })} onNewChat={() => setNewOpen(true)} />
          : <Box sx={{ height: '100%', display: 'grid', placeItems: 'center', p: 3 }}>
              {ended
                ? <EndedState kind={ended} onNewChat={() => setNewOpen(true)} />
                : <EmptyState art={<MessagesArt />} title={all.length ? t('msg_pick_title') : t('msg_empty_title')} body={all.length ? t('msg_pick_body') : t('msg_empty_body')} action={all.length ? undefined : { label: t('msg_new_chat'), onClick: () => setNewOpen(true) }} />}
            </Box>}
      </Box>}
    </Paper>

    {messenger && <NewChatSheet open={newOpen} onClose={() => setNewOpen(false)} messenger={messenger} onStarted={chat => { setNewOpen(false); select(chat) }} />}
    {messenger && current && <ChatDetailsSheet open={detailsOpen} onClose={() => setDetailsOpen(false)} chat={current} messenger={messenger} nameOf={nameOf} faceOf={faceOf} focus={detailsFocus} onLeft={() => { setDetailsOpen(false); select('') }} />}
    {messenger && <DevicesSheet open={devicesOpen} onClose={() => setDevicesOpen(false)} messenger={messenger} />}
    {messenger && <KeepSheet open={keepOpen} onClose={() => setKeepOpen(false)} messenger={messenger} />}
    <RowMenu menu={rowMenu} label={t('msg_chat_actions', { name: rowChat ? chatTitle(rowChat, nameOf, t('msg_just_you')) : '' })} items={rowItems} />
    <LeaveDialog chat={leaving} onClose={() => setLeaving(null)} onConfirm={confirmLeave} />
  </Box>
}

// ── A chat in the list ───────────────────────────────────────────────────────

const ChatRow = memo(function ChatRow ({ id, title, group, members, me, faceOf, preview, time, unread, muted, active, menuOpen, onSelect, rowProps, openMenu }: {
  id: string; title: string; group: boolean; members: string; me: string; faceOf: FaceOf; preview: string; time: string; unread: number; muted: boolean; active: boolean; menuOpen: boolean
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
      sx={{ all: 'unset', boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', gap: 1.5, px: 1.5, py: 1.25, borderRadius: 3, cursor: 'pointer',
        bgcolor: theme => active ? theme.tokens.fillSecondary : 'transparent', '&:hover': { bgcolor: theme => active ? theme.tokens.fillSecondary : theme.tokens.fillTertiary },
        '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      <ChatAvatar others={members ? members.split(',') : []} group={group} me={me} size={40} faceOf={faceOf} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" gap={0.75}>
          <Typography variant="body2" fontWeight={unread ? 700 : 600} noWrap sx={{ flex: 1 }}>{title}</Typography>
          {muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 14, color: 'text.secondary', flexShrink: 0 }} />}
          <Typography className="chat-time" variant="caption" color="text.secondary" sx={{ flexShrink: 0, minWidth: 28, textAlign: 'end', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>{time}</Typography>
        </Stack>
        <Stack direction="row" alignItems="center" gap={1}>
          <Typography variant="caption" color={unread ? 'text.primary' : 'text.secondary'} noWrap sx={{ flex: 1, display: 'block' }}>{preview}</Typography>
          {unread > 0 && <Box component="span" aria-label={t('msg_unread_count', { count: unread })} sx={{ minWidth: 20, height: 20, px: 0.75, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, bgcolor: muted ? 'action.disabled' : 'text.primary', color: 'background.default' }}>{unread}</Box>}
        </Stack>
      </Box>
    </Box>
    <Tooltip title={t('msg_more')}>
      <IconButton className="chat-more" size="small" aria-label={t('msg_chat_actions', { name: title })} aria-haspopup="menu" aria-expanded={menuOpen || undefined} onClick={event => openMenu(id, event.currentTarget)}
        sx={{ position: 'absolute', top: 9, insetInlineEnd: 10, width: 28, height: 28, opacity: 0, color: 'text.secondary', transition: 'opacity 120ms', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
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
    try { onStarted(await messenger.startChat(persons, persons.length > 1 ? groupName : undefined)) } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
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
            <Typography variant="body2" fontWeight={600} noWrap>{nameOf(pastedRow)}</Typography>
            <Typography variant="caption" color="text.secondary">{t('msg_new_chat_pasted_row')}</Typography>
          </Box>
          <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 24, color: 'text.primary', mr: 1 }} />
        </Stack>
      </Box>}
      {shown.map(c => <Box component="li" key={c.recipient} sx={{ listStyle: 'none' }}>
        <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.75, borderRadius: 2, cursor: 'pointer', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
          <ContactAvatar contact={c} size={32} />
          <Typography variant="body2" fontWeight={600} noWrap sx={{ flex: 1 }}>{c.name || nameOf(c.recipient)}</Typography>
          <Checkbox checked={picked.includes(c.recipient)} onChange={() => toggle(c.recipient)} inputProps={{ 'aria-label': c.name || shortKey(c.recipient) }} />
        </Box>
      </Box>)}
      {!shown.length && !pasted && <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3, textWrap: 'balance' }}>{people.length ? t('msg_new_chat_no_match') : t('msg_new_chat_no_contacts')}</Typography>}
    </Box>
  </BottomSheet>
}

// ── Chat details ─────────────────────────────────────────────────────────────

function ChatDetailsSheet ({ open, onClose, chat, messenger, nameOf, faceOf, focus, onLeft }: { open: boolean; onClose: () => void; chat: ChatSummary; messenger: Messenger; nameOf: (key: string) => string; faceOf: FaceOf; focus?: 'name' | 'add'; onLeft: () => void }) {
  const { t } = useTranslation()
  const history = useHistory()
  const { contacts } = useContacts()
  const [name, setName] = useState(chat.name ?? '')
  const [adding, setAdding] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  useEffect(() => { if (open) { setName(chat.name ?? ''); setAdding(focus === 'add'); setConfirmLeave(false) } }, [open, chat.id, focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const me = messenger.getSnapshot().me?.w ?? ''
  const group = chat.others.length > 1 || !!chat.name
  const devicesLabel = (person: string) => { const n = messenger.devicesOf(person).length; return n > 1 ? t('msg_devices_count', { count: n }) : '' }
  const candidates = contacts.filter(c => c.kind === 'identity' && !chat.persons.includes(c.recipient))
  const saveName = () => { if (name.trim() !== (chat.name ?? '')) void messenger.rename(chat.id, name).catch(error => toast.error((error as Error).message)) }
  return <BottomSheet open={open} onClose={() => { saveName(); onClose() }} title={chatTitle(chat, nameOf, t('msg_just_you'))} icon={<ChatAvatar others={chat.others} group={group} me={me} size={32} faceOf={faceOf} />} width="xs">
    {group && <TextField size="small" fullWidth label={t('msg_group_name')} value={name} onChange={event => setName(event.target.value)} onBlur={saveName} autoFocus={focus === 'name'} inputProps={{ maxLength: 80 }} sx={{ mb: 2 }} />}
    <Typography variant="overline" color="text.secondary" component="h3">{t('msg_people_count', { count: chat.persons.length })}</Typography>
    <Box component="ul" sx={{ m: 0, p: 0, mb: 1 }}>
      {chat.persons.map(person => <Box component="li" key={person} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 0.75 }}>
        <PersonAvatar person={person} me={me} size={32} faceOf={faceOf} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" fontWeight={600} noWrap>{person === me ? t('msg_you') : nameOf(person)}</Typography>
          {devicesLabel(person) && <Typography variant="caption" color="text.secondary">{devicesLabel(person)}</Typography>}
        </Box>
        {person !== me && !findContact(contacts, person) && <Tooltip title={t('msg_add_contact')}>
          <IconButton size="small" aria-label={t('msg_add_contact_name', { name: nameOf(person) })} onClick={() => { onClose(); history.push(addContactPath(person, nameOf(person))) }} sx={{ color: 'text.secondary' }}><PersonAddOutlineIcon fontSize="small" /></IconButton>
        </Tooltip>}
        {person !== me && <Button size="small" startIcon={<ArrowDownLeftIcon fontSize="small" />} onClick={() => { onClose(); history.push(`/dashboard/payments?tab=receive&from=${encodeURIComponent(person)}`) }} sx={{ borderRadius: 999, color: 'text.secondary' }}>{t('msg_request')}</Button>}
      </Box>)}
    </Box>
    {chat.state === 'active' && (adding
      ? <Box sx={{ mb: 2 }}>
          {candidates.length ? candidates.map(c => <Stack key={c.recipient} direction="row" alignItems="center" gap={1.5} sx={{ py: 0.5 }}>
            <ContactAvatar contact={c} size={28} />
            <Typography variant="body2" noWrap sx={{ flex: 1 }}>{c.name || nameOf(c.recipient)}</Typography>
            <Button size="small" onClick={() => { void messenger.addPeople(chat.id, [c.recipient]).then(() => toast.success(t('msg_added', { name: c.name || nameOf(c.recipient) }))) }}>{t('msg_add')}</Button>
          </Stack>) : <Typography variant="body2" color="text.secondary">{t('msg_no_more_contacts')}</Typography>}
        </Box>
      : <Button startIcon={<AddIcon />} onClick={() => setAdding(true)} sx={{ mb: 2, borderRadius: 999 }}>{t('msg_add_people')}</Button>)}
    <Stack direction="row" alignItems="center" sx={{ py: 1, borderTop: '1px solid', borderColor: theme => theme.tokens.separator }}>
      <Box sx={{ flex: 1 }}>
        <Typography variant="body2" fontWeight={600} id="msg-mute-title">{t('msg_mute')}</Typography>
        <Typography variant="caption" color="text.secondary" id="msg-mute-hint">{t('msg_mute_hint')}</Typography>
      </Box>
      <Switch checked={!!chat.muted} onChange={event => void messenger.setMuted(chat.id, event.target.checked)} inputProps={{ 'aria-labelledby': 'msg-mute-title', 'aria-describedby': 'msg-mute-hint' }} />
    </Stack>
    <Box sx={{ pt: 2 }}>
      {confirmLeave
        ? <Stack gap={1}>
            <Typography variant="body2" color="text.secondary">{t('msg_leave_confirm')}</Typography>
            <Stack direction="row" gap={1}>
              <Button fullWidth onClick={() => setConfirmLeave(false)} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
              <Button fullWidth color="error" variant="contained" onClick={() => { void messenger.leave(chat.id).then(onLeft) }} sx={{ borderRadius: '14px' }}>{t('msg_leave')}</Button>
            </Stack>
          </Stack>
        : <Button color="error" startIcon={<LogOutOutlineIcon />} onClick={() => setConfirmLeave(true)} sx={{ borderRadius: 999 }}>{t('msg_leave')}</Button>}
    </Box>
  </BottomSheet>
}

// ── Leaving ──────────────────────────────────────────────────────────────────

/** Leaving ends the chat on every device of this profile, so every way to leave asks here first. */
function LeaveDialog ({ chat, onClose, onConfirm }: { chat: { id: string; title: string } | null; onClose: () => void; onConfirm: () => Promise<void> }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  // Kept while the dialog fades out, so its words don't change as it goes.
  const [shown, setShown] = useState(chat)
  useEffect(() => { if (chat) setShown(chat) }, [chat])
  const confirm = async () => {
    setBusy(true)
    try { await onConfirm() } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
  return <Dialog open={!!chat} onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="msg-leave-title" aria-describedby="msg-leave-body">
    <DialogTitle id="msg-leave-title">{t('msg_leave_title', { name: shown?.title ?? '' })}</DialogTitle>
    <DialogContent><DialogContentText id="msg-leave-body">{t('msg_leave_confirm')}</DialogContentText></DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
      <Button autoFocus disabled={busy} onClick={onClose} sx={{ borderRadius: '14px', minHeight: 40, bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button color="error" variant="contained" disabled={busy} onClick={() => void confirm()} sx={{ borderRadius: '14px', minHeight: 40 }}>{t('msg_leave')}</Button>
    </DialogActions>
  </Dialog>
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
    try { await messenger.setRetention(days) } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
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
  const me = snapshot.me?.d
  const linkDevice = () => { onClose(); history.push('/dashboard/settings/devices') }
  const look = async () => {
    setBusy(true)
    try { await messenger.linkDevices(); toast.success(t('msg_devices_checked')) } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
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
          <Typography variant="caption" color="text.secondary">{t('msg_linked_on', { date: new Date(device.at).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }) })}</Typography>
        </Box>
        {device.d !== me && <Tooltip title={t('msg_unlink')}><IconButton aria-label={t('msg_unlink_device', { name: device.label })} onClick={() => { void messenger.removeDevice(device.d).then(() => toast.success(t('msg_unlinked', { name: device.label }))) }}><UnlinkOutlineIcon /></IconButton></Tooltip>}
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
  </BottomSheet>
}
