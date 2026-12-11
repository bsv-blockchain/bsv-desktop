/**
 * One conversation: its header (who, how many devices or people, Pay, Add to contacts, a menu),
 * the messages (by day, grouped by sender, replies quoted, reactions, payment cards) and the
 * composer (Enter sends, Shift+Enter a new line, reply bar). While there is nothing to show, a
 * state screen takes the messages' place (StateScreens.tsx): a request shows Accept / Decline, a
 * chat being set up says who it's waiting for, an empty one says hello.
 *
 * Menus (RowMenu): the header's ⋯ (details, contact, pay, mute, rename, add people, leave) and a
 * message's (react, reply, copy), from its hover ⋯ button or a right-click.
 *
 * The messages are virtualised (@tanstack/react-virtual): only the rows near the view are in the
 * page, each measured as it renders. The view stays at the bottom while you're there, so new
 * messages show; near the top it loads the next older page and keeps the message you were reading
 * where it was. The list is a log whose own announcing is off (older pages would be read out);
 * a separate polite live region reads out new messages from others instead.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, CircularProgress, IconButton, Menu, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { EmptyState } from '../../../components/art/EmptyState'
import { ChatRequestArt } from '../../../components/art/ChatRequestArt'
import { ArrowBackIcon, ArrowUndoOutlineIcon, CloseIcon, CopyOutlineIcon, EllipsisHorizontalIcon, InformationCircleOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PaperPlaneOutlineIcon, PencilOutlineIcon, PeopleOutlineIcon, PersonAddOutlineIcon, PersonOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import { ArrowDownLeftIcon, ArrowUpRightIcon } from '../../../components/icons/moneyArrows'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import type { ChatMessage, ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { payInChat, setOpenChat, useMessages } from '../../../services/messaging/messagingStore'
import { toast } from '../../../utils/toast'
import { addContactPath, chatTitle, formatWith, useIsContact, waitingForOtherDevice } from './names'
import { ChatAvatar, PersonAvatar, type FaceOf } from './PersonAvatar'
import { HelloState, JoiningState, StatePane, WaitingDeviceState, WaitingState, EndedState } from './StateScreens'

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏']
const GROUP_GAP_MS = 5 * 60_000
/** Within this many pixels of the bottom counts as "at the bottom" (new messages keep it there). */
const PIN_SLACK = 80
/** Within this many pixels of the top, the next older page loads. */
const LOAD_OLDER_AT = 400

interface Row { message: ChatMessage; newDay: boolean; first: boolean; last: boolean }

export default function Thread ({ chat, messenger, nameOf, faceOf, onBack, onDetails, onLeave, onNewChat }: {
  chat: ChatSummary
  messenger: Messenger
  nameOf: (key: string) => string
  faceOf: FaceOf
  onBack?: () => void
  /** the details sheet; `focus` puts the cursor in its group name, or opens its add-people list */
  onDetails: (focus?: 'name' | 'add') => void
  /** ask to leave (the page confirms first) */
  onLeave: () => void
  onNewChat: () => void
}) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { snapshot } = useMessages()
  const isContact = useIsContact()
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [sending, setSending] = useState(false)
  const [payMenu, setPayMenu] = useState<HTMLElement | null>(null)
  const threadMenu = useRowMenu<string>()
  const messageMenu = useRowMenu<ChatMessage>()
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const scroller = useRef<HTMLDivElement | null>(null)
  const input = useRef<HTMLTextAreaElement | null>(null)
  /** Whether the view is at the bottom (it stays there as messages arrive). */
  const pinned = useRef(true)
  // messagesOf gives the same list until this chat's messages change, so the rows below are worked out again only then.
  const messages = useMemo(() => messenger.messagesOf(chat.id), [messenger, chat.id, snapshot.rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const title = chatTitle(chat, nameOf, t('msg_just_you'))
  const group = chat.others.length > 1 || !!chat.name
  const me = snapshot.me?.w ?? messenger.getSnapshot().me?.w ?? ''
  const other = !group && chat.others.length === 1 ? chat.others[0] : ''
  const hasOlder = messages.length > 0 && messenger.hasOlder(chat.id)

  useEffect(() => { setOpenChat(chat.id); return () => setOpenChat('') }, [chat.id])
  // Read once on screen, and as new ones arrive.
  useEffect(() => { if (chat.unread) void messenger.markRead(chat.id) }, [chat.id, chat.unread, messenger])
  useEffect(() => { setDraft(''); setReplyTo(null); setAnnouncement('') }, [chat.id])

  const send = async () => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    pinned.current = true
    try {
      await messenger.send(chat.id, text, replyTo?.id)
      setDraft(''); setReplyTo(null)
    } catch (error) {
      toast.error((error as Error).message || t('msg_send_failed'))
    } finally { setSending(false); input.current?.focus() }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
    if (event.key === 'Escape' && replyTo) { event.preventDefault(); setReplyTo(null) }
  }
  const pay = (person: string) => {
    payInChat(chat.id, person)
    history.push(`/dashboard/payments?tab=send&to=${encodeURIComponent(person)}`)
  }

  const request = (person: string) => history.push(`/dashboard/payments?tab=receive&from=${encodeURIComponent(person)}`)
  const check = () => { void messenger.refresh().then(() => toast.success(t('msg_check_done')), error => toast.error((error as Error).message)) }
  const findDevices = () => { void messenger.linkDevices().then(() => toast.success(t('msg_devices_checked')), error => toast.error((error as Error).message)) }
  const fail = (error: unknown) => toast.error((error as Error).message)

  /** The header's menu, in groups: this chat, the person, how it behaves, leaving. */
  const threadItems = (): RowMenuItem[] => {
    const person = !group && chat.others.length === 1 ? chat.others[0] : ''
    const active = chat.state === 'active'
    const groups: RowMenuItem[][] = [
      [
        ...(chat.state !== 'request' ? [{ label: t('msg_details'), icon: <InformationCircleOutlineIcon />, onClick: () => onDetails() }] : []),
        ...(person ? [isContact(person)
          ? { label: t('msg_view_contact'), icon: <PersonOutlineIcon />, onClick: () => history.push(`/dashboard/contacts?open=${encodeURIComponent(person)}`) }
          : { label: t('msg_add_contact'), icon: <PersonAddOutlineIcon />, onClick: () => history.push(addContactPath(person, nameOf(person))) }] : []),
      ],
      active && person ? [
        { label: t('msg_pay_person', { name: nameOf(person) }), icon: <ArrowUpRightIcon />, onClick: () => pay(person) },
        { label: t('msg_request_from', { name: nameOf(person) }), icon: <ArrowDownLeftIcon />, onClick: () => request(person) },
      ] : [],
      chat.state !== 'request' ? [
        { label: chat.muted ? t('msg_unmute') : t('msg_mute'), icon: chat.muted ? <NotificationsOutlineIcon /> : <NotificationsOffOutlineIcon />, onClick: () => { void messenger.setMuted(chat.id, !chat.muted).catch(fail) } },
        ...(active && group ? [{ label: t('msg_rename_group'), icon: <PencilOutlineIcon />, onClick: () => onDetails('name') }] : []),
        ...(active ? [{ label: t('msg_add_people'), icon: <PeopleOutlineIcon />, onClick: () => onDetails('add') }] : []),
      ] : [],
    ].filter(list => list.length)
    const items = groups.flatMap((list, index) => list.map((item, i) => (i === list.length - 1 && index < groups.length - 1 ? { ...item, dividerAfter: true } : item)))
    return [...items, chat.state === 'request'
      ? { label: t('msg_decline'), icon: <CloseIcon />, danger: true, onClick: () => { void messenger.decline(chat.id).catch(fail) } }
      : { label: chat.state === 'waiting' && chat.createdBy === me ? t('msg_cancel_request') : t('msg_leave'), icon: <LogOutOutlineIcon />, danger: true, onClick: onLeave }]
  }

  /** A message's menu: react, reply, copy. */
  const messageItems = (m: ChatMessage): RowMenuItem[] => [
    ...QUICK_REACTIONS.map((emoji, index) => ({ label: t('msg_react_with', { emoji }), icon: <Box component="span" aria-hidden="true" sx={{ fontSize: 16, lineHeight: 1 }}>{emoji}</Box>, onClick: () => onReact(m, emoji), dividerAfter: index === QUICK_REACTIONS.length - 1 })),
    { label: t('msg_reply'), icon: <ArrowUndoOutlineIcon />, onClick: () => onReply(m) },
    ...(m.kind === 'text' && m.body ? [{ label: t('msg_copy_text'), icon: <CopyOutlineIcon />, copy: () => m.body }] : []),
  ]

  const subtitle = group
    ? t('msg_people_count', { count: chat.persons.length })
    : (() => { const n = messenger.devicesOf(chat.others[0] ?? '').length; return n > 1 ? t('msg_devices_count', { count: n }) : '' })()

  // One formatter each (as toLocaleDateString / toLocaleTimeString with these options), not one per call.
  const formats = useMemo(() => ({
    day: new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }),
  }), [i18n.language])
  const day = useCallback((iso: string) => formatWith(formats.day, new Date(iso)), [formats])
  const time = (iso: string) => formatWith(formats.time, new Date(iso))
  const byId = useMemo(() => new Map(messages.map(m => [m.id, m])), [messages])
  const rows = useMemo<Row[]>(() => {
    // Each message's day, worked out once (and formatted once per calendar day), not three times a row.
    const named = new Map<number, string>()
    const days = messages.map(m => {
      const d = new Date(m.at)
      // The local calendar day (NaN for a bad date, which a Map keys like any other).
      const key = (d.getFullYear() * 16 + d.getMonth()) * 32 + d.getDate()
      let label = named.get(key)
      if (label === undefined) named.set(key, label = formatWith(formats.day, d))
      return label
    })
    return messages.map((m, index) => {
      const prev = messages[index - 1]
      const next = messages[index + 1]
      const newDay = !prev || days[index - 1] !== days[index]
      const first = newDay || !prev || prev.person !== m.person || Date.parse(m.at) - Date.parse(prev.at) > GROUP_GAP_MS
      const last = !next || next.person !== m.person || Date.parse(next.at) - Date.parse(m.at) > GROUP_GAP_MS || days[index + 1] !== days[index]
      return { message: m, newDay, first, last }
    })
  }, [messages, formats])

  // Stable for the rows (so a bubble that didn't change isn't drawn again); they act on the open chat.
  const actions = useRef({ reply: (_m: ChatMessage) => {}, react: (_m: ChatMessage, _emoji: string) => {} })
  actions.current = {
    reply: m => { setReplyTo(m); input.current?.focus() },
    react: (m, emoji) => { void messenger.react(chat.id, m.id, emoji).catch(error => toast.error((error as Error).message)) },
  }
  const onReply = useCallback((m: ChatMessage) => actions.current.reply(m), [])
  const onReact = useCallback((m: ChatMessage, emoji: string) => actions.current.react(m, emoji), [])

  // ── The list: row 0 is the top (older-page spinner, request card, waiting or empty note), then one row per message.
  const virtualizer = useVirtualizer({
    count: rows.length + 1,
    getScrollElement: () => scroller.current,
    estimateSize: index => (index === 0 ? 40 : 56),
    getItemKey: index => (index === 0 ? '__top' : rows[index - 1].message.id),
    overscan: 8,
    paddingStart: 16,
    paddingEnd: 16,
  })
  const totalSize = virtualizer.getTotalSize()

  /** The message to keep in place while an older page loads: its id and how far it sat below the top of the view. */
  const anchor = useRef<{ key: string; offset: number } | null>(null)
  const loading = useRef(false)

  useLayoutEffect(() => { pinned.current = true; anchor.current = null }, [chat.id])

  const loadOlder = async () => {
    const el = scroller.current
    if (loading.current || !el || !hasOlder) return
    loading.current = true
    setLoadingOlder(true)
    const top = virtualizer.getVirtualItems().find(item => item.index > 0 && item.end > el.scrollTop)
    anchor.current = top ? { key: String(top.key), offset: top.start - el.scrollTop } : null
    let more = false
    try { more = await messenger.loadOlder(chat.id) } catch (error) { console.warn('[Messages] older messages:', error) } finally {
      if (!more) anchor.current = null
      loading.current = false
      setLoadingOlder(false)
    }
  }

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_SLACK
    if (el.scrollTop < LOAD_OLDER_AT) void loadOlder()
  }

  // After the rows change: put the anchored message back where it was (an older page came in),
  // or stay at the bottom (a new message, or the first page).
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const held = anchor.current
    if (held) {
      const index = rows.findIndex(r => r.message.id === held.key)
      const item = index >= 0 ? virtualizer.measurementsCache[index + 1] : undefined
      if (item && index > 0) { anchor.current = null; el.scrollTop = item.start - held.offset; return }
    }
    if (pinned.current) el.scrollTop = el.scrollHeight
  }, [rows, totalSize]) // eslint-disable-line react-hooks/exhaustive-deps

  // A short thread that doesn't fill the view: load older pages until it does (or none are left).
  useEffect(() => {
    const el = scroller.current
    if (el && hasOlder && !loadingOlder && el.scrollHeight <= el.clientHeight + LOAD_OLDER_AT) void loadOlder()
  }, [rows, hasOlder, loadingOlder]) // eslint-disable-line react-hooks/exhaustive-deps

  // Read out new messages from others (not older pages, history from another device, or your own).
  const newest = useRef<{ chat: string; message?: ChatMessage }>({ chat: '' })
  useEffect(() => {
    const latest = messages[messages.length - 1]
    const before = newest.current
    newest.current = { chat: chat.id, message: latest }
    if (!latest || before.chat !== chat.id || !before.message || before.message.id === latest.id || latest.own) return
    if (latest.at < before.message.at) return
    setAnnouncement(t('msg_new_from', { name: nameOf(latest.person), body: latest.kind === 'payment' ? t('msg_payment_preview') : latest.body || t('msg_unsupported') }))
  }, [messages]) // eslint-disable-line react-hooks/exhaustive-deps

  // What the chat is waiting on, if anything (the state screen), and whether it stands in for the messages.
  const thisDevice = snapshot.me?.d
  const kind: 'request' | 'waiting' | 'waiting-device' | 'joining' | 'hello' | 'left' | 'declined' | null =
    chat.state === 'request' ? 'request'
    : chat.state === 'waiting' ? (waitingForOtherDevice(chat, thisDevice) ? 'waiting-device' : chat.createdBy === me ? 'waiting' : 'joining')
    : chat.state === 'joining' ? 'joining'
    : chat.state === 'left' || chat.state === 'declined' ? chat.state
    : !messages.length && !chat.last ? 'hello' : null
  const fullScreen = !!kind && !messages.length && (kind !== 'hello' || chat.state === 'active')
  const stateScreen = (compact: boolean) => {
    switch (kind) {
      case 'request': return <RequestState chat={chat} messenger={messenger} nameOf={nameOf} faceOf={faceOf} compact={compact} />
      case 'waiting': return <WaitingState name={title} compact={compact} onCheck={check}
        you={<PersonAvatar person={me} me={me} size={56} />} them={<ChatAvatar others={chat.others} group={group} me={me} size={56} faceOf={faceOf} />} />
      case 'waiting-device': return <WaitingDeviceState compact={compact} onFind={findDevices} />
      case 'joining': return <JoiningState compact={compact} onCheck={check} />
      case 'hello': return <HelloState name={title} group={group} compact={compact} />
      case 'left': case 'declined': return <EndedState kind={kind} onNewChat={onNewChat} />
      default: return null
    }
  }

  const top = <Box>
    {hasOlder && <Box sx={{ height: 40, display: 'grid', placeItems: 'center' }}>
      {loadingOlder && <CircularProgress size={20} aria-label={t('msg_loading_older')} />}
    </Box>}
    {/* A chat that still waits on something but has history to read: the state, small, above it. */}
    {kind && kind !== 'hello' && !fullScreen && stateScreen(true)}
  </Box>

  return <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0 }}>
    {/* Header */}
    <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, minHeight: 64 }}>
      {onBack && <IconButton onClick={onBack} aria-label={t('back_button')} sx={{ ml: -0.5 }}><ArrowBackIcon /></IconButton>}
      <ChatAvatar others={chat.others} group={group} me={me} size={36} faceOf={faceOf} />
      <Box component="button" type="button" onClick={() => onDetails()} disabled={chat.state === 'request'} sx={{ all: 'unset', cursor: chat.state === 'request' ? 'default' : 'pointer', flex: 1, minWidth: 0, borderRadius: 1, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
        <Stack direction="row" alignItems="center" gap={0.75}>
          <Typography component="h2" variant="subtitle1" fontWeight={700} noWrap>{title}</Typography>
          {chat.muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 15, color: 'text.secondary', flexShrink: 0 }} />}
        </Stack>
        {subtitle && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{subtitle}</Typography>}
      </Box>
      {other && !isContact(other) && <Tooltip title={t('msg_add_contact')}>
        <IconButton onClick={() => history.push(addContactPath(other, nameOf(other)))} aria-label={t('msg_add_contact_name', { name: nameOf(other) })}><PersonAddOutlineIcon /></IconButton>
      </Tooltip>}
      {chat.state === 'active' && chat.others.length > 0 && <Button size="small" startIcon={<ArrowUpRightIcon fontSize="small" />} onClick={event => (chat.others.length === 1 ? pay(chat.others[0]) : setPayMenu(event.currentTarget))}
        sx={{ borderRadius: 999, px: 1.75, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>{t('msg_pay')}</Button>}
      <Tooltip title={t('msg_more')}><IconButton onClick={event => threadMenu.openFrom(chat.id, event.currentTarget)} aria-label={t('msg_chat_actions', { name: title })} aria-haspopup="menu" aria-expanded={!!threadMenu.opened || undefined}><EllipsisHorizontalIcon /></IconButton></Tooltip>
      <Menu anchorEl={payMenu} open={!!payMenu} onClose={() => setPayMenu(null)}>
        {chat.others.map(person => <MenuItem key={person} onClick={() => { setPayMenu(null); pay(person) }}>{t('msg_pay_person', { name: nameOf(person) })}</MenuItem>)}
      </Menu>
    </Stack>

    {/* Messages: a log (focusable, so the keyboard can scroll it) whose rows render only near the view. With none to show, the chat's state takes the place. */}
    {fullScreen ? <StatePane>{stateScreen(false)}</StatePane> : <Box ref={scroller} role="log" aria-live="off" aria-label={t('msg_conversation_with', { name: title })} aria-busy={loadingOlder || undefined} tabIndex={0} onScroll={onScroll}
      sx={{ flex: 1, overflowY: 'auto', overflowAnchor: 'none', px: { xs: 1.5, sm: 2.5 }, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      <Box sx={{ position: 'relative', width: '100%', height: totalSize }}>
        {virtualizer.getVirtualItems().map(item => {
          const row = item.index > 0 ? rows[item.index - 1] : undefined
          // flow-root keeps the rows' margins inside them, so the measured height is the real one.
          return <Box key={item.key} data-index={item.index} ref={virtualizer.measureElement} sx={{ position: 'absolute', top: 0, left: 0, width: '100%', display: 'flow-root' }} style={{ transform: `translateY(${item.start}px)` }}>
            {!row ? top : <>
              {row.newDay && <Typography variant="caption" color="text.secondary" component="p" sx={{ textAlign: 'center', my: 2, fontWeight: 600 }}>{day(row.message.at)}</Typography>}
              <Bubble me={me} message={row.message} first={row.first} last={row.last} group={group} nameOf={nameOf} time={time(row.message.at)} quoted={row.message.replyTo ? byId.get(row.message.replyTo) : undefined}
                faceOf={faceOf} rowProps={messageMenu.rowProps} openMenu={messageMenu.openFrom} onReply={onReply} onReact={onReact} />
            </>}
          </Box>
        })}
      </Box>
    </Box>}
    <Box role="status" aria-live="polite" sx={visuallyHidden}>{announcement}</Box>

    {/* Composer */}
    {chat.state === 'active' && <Box sx={{ px: 2, pb: 2, pt: 1 }}>
      {replyTo && <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1, pl: 1.5, borderLeft: '3px solid', borderColor: 'text.primary' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>{t('msg_replying_to', { name: replyTo.own ? t('msg_you') : nameOf(replyTo.person) })}</Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{replyTo.body}</Typography>
        </Box>
        <IconButton size="small" onClick={() => setReplyTo(null)} aria-label={t('msg_cancel_reply')}><CloseIcon fontSize="small" /></IconButton>
      </Stack>}
      <Stack direction="row" alignItems="flex-end" gap={1}>
        <TextField inputRef={input} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} placeholder={t('msg_placeholder', { name: group ? title : nameOf(chat.others[0] ?? '') })}
          multiline maxRows={6} fullWidth size="small" inputProps={{ 'aria-label': t('msg_message_label'), maxLength: 4000 }}
          sx={{ '& .MuiOutlinedInput-root': { borderRadius: '20px', bgcolor: theme => theme.tokens.fillTertiary, '& fieldset': { border: 'none' }, py: 1.1, px: 2 } }} />
        <Tooltip title={t('msg_send')}><span>
          <IconButton onClick={() => void send()} disabled={!draft.trim() || sending} aria-label={t('msg_send')}
            sx={{ width: 40, height: 40, bgcolor: 'text.primary', color: 'background.default', '&:hover': { bgcolor: 'text.primary', opacity: 0.85 }, '&.Mui-disabled': { bgcolor: theme => theme.tokens.fillSecondary, color: theme => theme.tokens.textDisabled } }}>
            <PaperPlaneOutlineIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </span></Tooltip>
      </Stack>
    </Box>}
    <RowMenu menu={threadMenu} label={t('msg_chat_actions', { name: title })} items={threadItems} />
    <RowMenu menu={messageMenu} label={t('msg_message_actions')} items={messageItems} />
  </Box>
}

/** Someone not in your contacts asking to chat (or to join a group): their face, who, and Accept / Decline. */
function RequestState ({ chat, messenger, nameOf, faceOf, compact }: { chat: ChatSummary; messenger: Messenger; nameOf: (key: string) => string; faceOf: FaceOf; compact: boolean }) {
  const { t } = useTranslation()
  const history = useHistory()
  const isContact = useIsContact()
  const [busy, setBusy] = useState(false)
  const from = nameOf(chat.createdBy)
  const act = async (accept: boolean) => {
    setBusy(true)
    try { await (accept ? messenger.accept(chat.id) : messenger.decline(chat.id)) } catch (error) { toast.error((error as Error).message) } finally { setBusy(false) }
  }
  return <EmptyState compact={compact} art={<ChatRequestArt scale={compact ? 0.7 : 1} face={<PersonAvatar person={chat.createdBy} faceOf={faceOf} size={40} />} />}
    title={chat.name ? t('msg_request_group', { name: from, group: chat.name }) : t('msg_request_dm', { name: from })}
    body={t('msg_request_body')}
    extra={<>
      <Stack direction="row" gap={1.25} sx={{ width: '100%', maxWidth: 340 }}>
        <Button fullWidth disabled={busy} onClick={() => void act(false)} sx={{ borderRadius: '14px', minHeight: 44, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }}>{t('msg_decline')}</Button>
        <Button fullWidth variant="contained" disabled={busy} onClick={() => void act(true)} sx={{ borderRadius: '14px', minHeight: 44 }}>{t('msg_accept')}</Button>
      </Stack>
      {!isContact(chat.createdBy) && <Button size="small" startIcon={<PersonAddOutlineIcon fontSize="small" />} disabled={busy} onClick={() => history.push(addContactPath(chat.createdBy, from))}
        aria-label={t('msg_add_contact_name', { name: from })} sx={{ mt: 1.5, minHeight: 32, borderRadius: 999, px: 1.5, color: 'text.secondary' }}>{t('msg_add_contact')}</Button>}
    </>} />
}

const Bubble = memo(function Bubble ({ message: m, first, last, group, nameOf, faceOf, time, quoted, rowProps, openMenu, onReply, onReact, me }: {
  message: ChatMessage; first: boolean; last: boolean; group: boolean; nameOf: (key: string) => string; faceOf: FaceOf; time: string; quoted?: ChatMessage; me: string
  rowProps: (m: ChatMessage) => object; openMenu: (m: ChatMessage, anchor: HTMLElement) => void
  onReply: (m: ChatMessage) => void; onReact: (m: ChatMessage, emoji: string) => void
}) {
  const { t } = useTranslation()
  const own = m.own
  const radius = (top: boolean, bottom: boolean) => own
    ? `20px ${top ? 20 : 6}px ${bottom ? 20 : 6}px 20px`
    : `${top ? 20 : 6}px 20px 20px ${bottom ? 20 : 6}px`
  const reactions = Object.entries(m.reactions ?? {})
  return <Stack direction="row" justifyContent={own ? 'flex-end' : 'flex-start'} gap={1} {...rowProps(m)} sx={{ mt: first ? 1.5 : 0.25, '&:hover .msg-actions, &:focus-within .msg-actions, & .msg-actions:has([aria-expanded="true"])': { opacity: 1 } }}>
    {!own && group && <Box sx={{ width: 28, flexShrink: 0, alignSelf: 'flex-end' }}>{last && <PersonAvatar person={m.person} me={me} size={28} faceOf={faceOf} />}</Box>}
    <Box sx={{ maxWidth: 'min(72%, 560px)', display: 'flex', flexDirection: 'column', alignItems: own ? 'flex-end' : 'flex-start' }}>
      {first && !own && group && <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ ml: 1.5, mb: 0.25 }}>{nameOf(m.person)}</Typography>}
      <Stack direction={own ? 'row-reverse' : 'row'} alignItems="center" gap={0.5}>
        {m.kind === 'payment' && m.payment
          ? <Box sx={{ px: 2, py: 1.5, borderRadius: radius(first, last), minWidth: 180, bgcolor: theme => alpha(theme.tokens.success, 0.12), border: '1px solid', borderColor: theme => alpha(theme.tokens.success, 0.3) }}>
              <Typography variant="caption" color="text.secondary" fontWeight={600} sx={{ display: 'block' }}>{own ? t('msg_payment_you_paid', { name: nameOf(m.payment.to) }) : m.payment.to === me ? t('msg_payment_paid_you', { name: nameOf(m.person) }) : t('msg_payment_paid_other', { name: nameOf(m.person), to: nameOf(m.payment.to) })}</Typography>
              <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}><AmountDisplay>{m.payment.sats}</AmountDisplay></Typography>
            </Box>
          : <Box sx={{
              px: 1.75, py: 1, borderRadius: radius(first, last), whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
              bgcolor: theme => own ? theme.palette.text.primary : theme.tokens.fillSecondary,
              color: own ? 'background.default' : 'text.primary',
            }}>
              {quoted && <Box sx={{ mb: 0.75, pl: 1, borderLeft: '2px solid', borderColor: 'currentColor', opacity: 0.75 }}>
                <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>{quoted.own ? t('msg_you') : nameOf(quoted.person)}</Typography>
                <Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{quoted.body}</Typography>
              </Box>}
              <Typography variant="body2" component="p" sx={{ color: 'inherit' }}>{m.body || t('msg_unsupported')}</Typography>
            </Box>}
        {/* On hover or focus: quick reactions, Reply and the message's menu (also on right-click). */}
        <Stack className="msg-actions" direction="row" alignItems="center" sx={{ opacity: 0, transition: 'opacity 120ms', '@media (hover: none)': { opacity: 1 }, '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
          {QUICK_REACTIONS.slice(0, 3).map(emoji => <IconButton key={emoji} size="small" onClick={() => onReact(m, emoji)} aria-label={t('msg_react_with', { emoji })} sx={{ fontSize: 15, width: 28, height: 28 }}>{emoji}</IconButton>)}
          <Tooltip title={t('msg_reply')}><IconButton size="small" onClick={() => onReply(m)} aria-label={t('msg_reply')} sx={{ width: 28, height: 28, color: 'text.secondary' }}><ArrowUndoOutlineIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
          <Tooltip title={t('msg_more')}><IconButton size="small" onClick={event => openMenu(m, event.currentTarget)} aria-label={t('msg_message_actions')} aria-haspopup="menu" sx={{ width: 28, height: 28, color: 'text.secondary' }}><EllipsisHorizontalIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
        </Stack>
      </Stack>
      {reactions.length > 0 && <Stack direction="row" gap={0.5} sx={{ mt: 0.25, flexWrap: 'wrap' }}>
        {reactions.map(([emoji, people]) => <Tooltip key={emoji} title={people.map(nameOf).join(', ')}><Box component="span" sx={{ px: 0.75, py: 0.1, borderRadius: 999, fontSize: 13, bgcolor: theme => theme.tokens.fillSecondary }}>{emoji}{people.length > 1 ? ` ${people.length}` : ''}</Box></Tooltip>)}
      </Stack>}
      {last && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.25, mx: 1 }}>
        {m.failed && <WarningOutlineIcon sx={{ fontSize: 13, color: 'warning.main' }} />}
        <Typography variant="caption" color={m.failed ? 'warning.main' : 'text.secondary'} sx={{ fontSize: 11 }}>{m.failed ? t('msg_not_delivered') : time}</Typography>
      </Stack>}
    </Box>
  </Stack>
})
