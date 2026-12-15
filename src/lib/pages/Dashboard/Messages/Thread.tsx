/**
 * One open chat (a DM, a group or a channel): its header, the messages (by day, grouped by
 * sender, reactions, thread summaries, payment cards; MessageBubble.tsx) and the composer
 * (Composer.tsx). While there is nothing to show, a state screen takes the messages' place
 * (StateScreens.tsx): a request shows Accept / Decline, a chat being set up says who it's waiting
 * for, an empty one says hello, a new channel says it's the start of #name.
 *
 * A DM's header shows who, Pay and a menu (details, contact, pay, mute, rename, add people,
 * leave); a channel's is ChannelHeader.tsx. A one-to-one chat with someone who isn't a contact
 * has a quiet "Not in your contacts" bar under it (PersonName.tsx). A message's menu (from its hover ⋯ button
 * or a right-click): the most used reactions, Add reaction, Reply in thread, Copy text. Replies
 * go in threads (ThreadPanel.tsx, opened by the page); older quoted replies still show quoted.
 * An archived channel shows a banner in place of the composer.
 *
 * The messages are virtualised (@tanstack/react-virtual): only the rows near the view are in the
 * page, each measured as it renders, and only those rows read their thread's summary
 * (`threadInfo`, kept in memory). The view stays at the bottom while you're there, so new
 * messages show; near the top it loads the next older page and keeps the message you were reading
 * where it was. The list is a log whose own announcing is off (older pages would be read out);
 * a separate polite live region reads out new messages from others instead.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, CircularProgress, IconButton, Menu, MenuItem, Stack, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { ChatRequestArt } from '../../../components/art/ChatRequestArt'
import { ArrowBackIcon, ChatbubbleOutlineIcon, CloseIcon, CopyOutlineIcon, EllipsisHorizontalIcon, HappyOutlineIcon, InformationCircleOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PencilOutlineIcon, PeopleOutlineIcon, PersonAddOutlineIcon, PersonOutlineIcon, PinOutlineIcon, TrashOutlineIcon } from '../../../components/icons'
import { ArrowDownLeftIcon, ArrowUpRightIcon } from '../../../components/icons/moneyArrows'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import type { AskChoice, ChatMessage, ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { chatPayPath, setOpenChat, useMessages } from '../../../services/messaging/messagingStore'
import { toast } from '../../../utils/toast'
import ChannelHeader from './ChannelHeader'
import type { DetailsSection } from './ChannelSheets'
import Composer from './Composer'
import { EmojiPicker } from './EmojiPicker'
import { MessageBubble } from './MessageBubble'
import { ago, editSource, excerpt, lastEditable, messageView, requestKind, shownText } from './messagesModel'
import { AgentTag, useIsAgent } from './agents'
import ConfirmDialog from './ConfirmDialog'
import PinnedButton from './PinnedButton'
import { LocalResponses, RequestConfirm, useChatCommands, type Bound } from './ChatCommands'
import { ChosenNameHint, askForNameOnce } from './YourName'
import { chatTitle, formatWith, titleIsGenerated, useIsContact, waitingForOtherDevice } from './names'
import { NotContactBar, PersonTrigger, usePersonCard } from './PersonName'
import { InCommonLine } from './InCommon'
import { ChatAvatar, PersonAvatar, type FaceOf } from './PersonAvatar'
import { ArchivedBanner, ChannelJoiningState, ChannelStartState, LateJoinNote, HelloState, JoiningState, StatePane, WaitingDeviceState, WaitingState, EndedState } from './StateScreens'
import { useFrequentEmoji } from './useFrequentEmoji'
import { useNow } from './useNow'
import { friendlyError } from './errors'
import { sendAskAnswer } from './AskCard'
import { showsAsk } from './askModel'

const GROUP_GAP_MS = 5 * 60_000
/** Within this many pixels of the bottom counts as "at the bottom" (new messages keep it there). */
const PIN_SLACK = 80
/** Within this many pixels of the top, the next older page loads. */
const LOAD_OLDER_AT = 400
/** How many older pages a search result is looked for in before giving up. */
const SEEK_PAGES = 40

interface Row { message: ChatMessage; newDay: boolean; first: boolean; last: boolean }

/** Where the reaction picker opens: beside a button, or where a menu was. */
export type PickerAt = { message: ChatMessage; anchorEl?: HTMLElement; position?: { top: number; left: number } }

export default function Thread ({ chat, messenger, nameOf, faceOf, workspaceName, onBack, onDetails, onLeave, onNewChat, onOpenThread, onChannelDetails, onInvite, onArchive, focusMessage, onFocused }: {
  chat: ChatSummary
  messenger: Messenger
  nameOf: (key: string) => string
  faceOf: FaceOf
  /** a channel's or channel request's workspace, when known */
  workspaceName?: string
  onBack?: () => void
  /** the details sheet; `focus` puts the cursor in its group name, or opens its add-people list */
  onDetails: (focus?: 'name' | 'add') => void
  /** ask to leave (the page confirms first) */
  onLeave: () => void
  onNewChat: () => void
  onOpenThread: (parent: string) => void
  onChannelDetails: (section: DetailsSection) => void
  onInvite: () => void
  onArchive: (archive: boolean) => void
  /** a message to go to (search found it): the list scrolls to it and marks it, reading older pages for it if needed */
  focusMessage?: string
  /** the message was taken in (the page drops it from the address) */
  onFocused?: () => void
}) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { snapshot } = useMessages()
  const isContact = useIsContact()
  const card = usePersonCard()
  const { frequent, note } = useFrequentEmoji()
  const now = useNow(60_000)
  const [payMenu, setPayMenu] = useState<HTMLElement | null>(null)
  const [picker, setPicker] = useState<PickerAt | null>(null)
  /** the message being edited in the composer, and one about to be deleted (asks first) */
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [deleting, setDeleting] = useState<ChatMessage | null>(null)
  /** a message just jumped to from the pinned list, marked for a moment */
  const [highlight, setHighlight] = useState('')
  const isAgent = useIsAgent()
  /** the message a /tip or /cancel applies to (from its menu), and text put in the composer */
  const [bound, setBound] = useState<Bound | null>(null)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null)
  const threadMenu = useRowMenu<string>()
  const messageMenu = useRowMenu<ChatMessage>()
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const scroller = useRef<HTMLDivElement | null>(null)
  /** Whether the view is at the bottom (it stays there as messages arrive). */
  const pinned = useRef(true)
  // messagesOf gives the same list until this chat's messages change, so the rows below are worked out again only then.
  const messages = useMemo(() => messenger.messagesOf(chat.id), [messenger, chat.id, snapshot.rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const channel = chat.kind === 'channel'
  const channelName = chat.x?.name ?? chat.name ?? ''
  const title = channel ? `#${channelName}` : chatTitle(chat, nameOf, t('msg_just_you'))
  const group = channel || chat.others.length > 1 || !!chat.name
  const me = snapshot.me?.w ?? messenger.getSnapshot().me?.w ?? ''
  const other = !group && chat.others.length === 1 ? chat.others[0] : ''
  const hasOlder = messages.length > 0 && messenger.hasOlder(chat.id)
  const archived = !!chat.x?.archived
  /** a channel someone else started: its messages from before you joined stay with the people who were in it then */
  const joinedLate = channel && !!me && chat.createdBy !== me
  const admin = !!chat.x?.admins.includes(me)
  const quick = frequent.slice(0, 3).join(',')
  const relative = useMemo(() => new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto', style: 'short' }), [i18n.language])

  useEffect(() => { setOpenChat(chat.id); return () => setOpenChat('') }, [chat.id])
  // Read once on screen, and as new ones arrive.
  useEffect(() => { if (chat.unread) void messenger.markRead(chat.id) }, [chat.id, chat.unread, messenger])
  useEffect(() => { setAnnouncement(''); setPicker(null); setEditing(null); setDeleting(null); setHighlight(''); setBound(null) }, [chat.id])
  const commands = useChatCommands({ chat, messenger, me, nameOf, bound })

  const send = useCallback(async (text: string) => {
    pinned.current = true
    await messenger.send(chat.id, text)
  }, [messenger, chat.id])
  const pay = (person: string) => {
    history.push(chatPayPath(chat.id, person))
  }

  const request = (person: string) => history.push(`/dashboard/payments?tab=receive&from=${encodeURIComponent(person)}`)
  const check = () => { void messenger.refresh().then(() => toast.success(t('msg_check_done')), error => toast.error(friendlyError(error))) }
  const findDevices = () => { void messenger.linkDevices().then(() => toast.success(t('msg_devices_checked')), error => toast.error(friendlyError(error))) }
  const fail = (error: unknown) => toast.error(friendlyError(error))

  /** A DM's header menu, in groups: this chat, the person, how it behaves, leaving. */
  const threadItems = (): RowMenuItem[] => {
    const person = !group && chat.others.length === 1 ? chat.others[0] : ''
    const active = chat.state === 'active'
    const groups: RowMenuItem[][] = [
      [
        ...(chat.state !== 'request' ? [{ label: t('msg_details'), icon: <InformationCircleOutlineIcon />, onClick: () => onDetails() }] : []),
        ...(person ? [isContact(person)
          ? { label: t('msg_view_contact'), icon: <PersonOutlineIcon />, onClick: () => history.push(`/dashboard/contacts?open=${encodeURIComponent(person)}`) }
          : { label: t('msg_add_contact'), icon: <PersonAddOutlineIcon />, onClick: () => card?.name(person) }] : []),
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

  /** A message's menu: the most used reactions, Add reaction, Reply in thread, Pin, Copy text, Edit, Delete. */
  const messageItems = (m: ChatMessage): RowMenuItem[] => {
    const at = messageMenu.opened
    const view = messageView(m, admin)
    // Deleted, or still on its way (no real id yet): nothing to do to it.
    if (view.deleted || view.sending) return []
    const pinnedHere = !!chat.pins?.some(p => p.id === m.id)
    return [
      ...frequent.slice(0, 5).map(emoji => ({ label: t('msg_react_with', { emoji }), icon: <Box component="span" aria-hidden="true" sx={{ fontSize: 16, lineHeight: 1 }}>{emoji}</Box>, onClick: () => onReact(m, emoji) })),
      { label: t('msg_emoji_add_reaction'), icon: <HappyOutlineIcon />, dividerAfter: true, onClick: () => setPicker({ message: m, anchorEl: at?.anchorEl?.isConnected ? at.anchorEl : undefined, position: at?.position }) },
      { label: t('msg_thread_reply'), icon: <ChatbubbleOutlineIcon />, onClick: () => onOpenThread(m.id) },
      { label: pinnedHere ? t('msg_unpin') : t('msg_pin'), icon: <PinOutlineIcon />, onClick: () => { void messenger.pin(chat.id, m.id, !pinnedHere).catch(fail) } },
      ...(!m.own && chat.state === 'active' && !archived ? [{ label: t('msg_cmd_tip'), icon: <ArrowUpRightIcon />, onClick: () => tip(m) }] : []),
      ...(view.canCancel ? [{ label: t('msg_cancel_request'), icon: <CloseIcon />, onClick: () => { void messenger.cancelRequest(chat.id, m.id).catch(fail) } }] : []),
      ...(m.kind === 'text' && m.body ? [{ label: t('msg_copy_text'), icon: <CopyOutlineIcon />, copy: () => m.body, dividerAfter: view.canEdit }] : []),
      ...(view.canEdit ? [{ label: t('msg_edit'), icon: <PencilOutlineIcon />, onClick: () => setEditing(m) }] : []),
      ...(view.canDelete ? [{ label: t('msg_delete'), icon: <TrashOutlineIcon />, danger: true, onClick: () => setDeleting(m) }] : []),
    ]
  }
  const pinNames = useMemo(() => new Map((chat.pins ?? []).map(p => [p.id, p.by])), [chat.pins])
  const editingSource = useMemo(() => (editing ? { id: editing.id, ...editSource(editing, nameOf) } : null), [editing?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveEdit = async (id: string, text: string) => {
    const target = editing
    if (!text) { setEditing(null); if (target) setDeleting(target); return }
    await messenger.edit(chat.id, id, text)
    setEditing(null)
  }
  const editLast = () => { const m = lastEditable(messages); if (m) setEditing(m) }
  /** "Tip" from a message's menu: /tip in the composer, applied to that message. */
  const tip = (m: ChatMessage) => { setBound({ id: m.id, person: m.person, own: m.own, request: m.request }); setPrefill(p => ({ text: '/tip ', n: (p?.n ?? 0) + 1 })) }

  const subtitle = group
    ? t('msg_people_count', { count: chat.persons.length })
    : (() => { const n = messenger.devicesOf(chat.others[0] ?? '').length; return n > 1 ? t('msg_devices_count', { count: n }) : '' })()

  // One formatter each (as toLocaleDateString / toLocaleTimeString with these options), not one per call.
  const formats = useMemo(() => ({
    day: new Intl.DateTimeFormat(i18n.language, { weekday: 'long', day: 'numeric', month: 'long' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }),
  }), [i18n.language])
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
  const dayOf = useCallback((iso: string) => formatWith(formats.day, new Date(iso)), [formats])

  // Stable for the rows (so a bubble that didn't change isn't drawn again); they act on the open chat.
  const actions = useRef({ react: (_m: ChatMessage, _emoji: string) => {}, thread: (_parent: string) => {}, picker: (_m: ChatMessage, _anchor: HTMLElement) => {}, pay: (_m: ChatMessage) => {}, jump: (_id: string) => {} })
  actions.current = {
    pay: m => commands.payRequest(m),
    jump: id => { const target = byId.get(id); if (!target || !jumpTo(target)) toast.info(t('msg_pin_not_loaded')) },
    react: (m, emoji) => { note(emoji); void messenger.react(chat.id, m.id, emoji).catch(error => toast.error(friendlyError(error))) },
    thread: parent => onOpenThread(parent),
    picker: (m, anchorEl) => setPicker({ message: m, anchorEl }),
  }
  const onReact = useCallback((m: ChatMessage, emoji: string) => actions.current.react(m, emoji), [])
  const onThread = useCallback((parent: string) => actions.current.thread(parent), [])
  const onPicker = useCallback((m: ChatMessage, anchor: HTMLElement) => actions.current.picker(m, anchor), [])
  const onPayRequest = useCallback((m: ChatMessage) => actions.current.pay(m), [])
  const onJumpTo = useCallback((id: string) => actions.current.jump(id), [])
  const onAnswerAsk = useCallback((m: ChatMessage, choice: AskChoice) => sendAskAnswer(messenger, m, me, choice), [messenger, me])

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

  /** Takes the list to a message (from the pinned list) and marks it for a moment; false when it isn't loaded. */
  const jumpTo = (m: ChatMessage): boolean => {
    if (m.thread && !m.alsoChat) { onOpenThread(m.thread); return true }
    const index = rows.findIndex(r => r.message.id === m.id)
    if (index < 0) return false
    pinned.current = false
    virtualizer.scrollToIndex(index + 1, { align: 'center' })
    setHighlight(m.id)
    setTimeout(() => setHighlight(h => (h === m.id ? '' : h)), 2200)
    return true
  }

  // A message to go to: taken in once, then looked for in what's loaded, then in older pages (at most
  // SEEK_PAGES of them); found, the list goes to it, else a note says it isn't here.
  const [seek, setSeek] = useState('')
  const sought = useRef('')
  useEffect(() => {
    if (!focusMessage) return
    setSeek(focusMessage); sought.current = ''
    onFocused?.()
  }, [focusMessage, chat.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Another chat opened without a message to go to: stop looking (a search still loading pages for
  // the last chat neither jumps there later nor says "not here" over this one).
  useEffect(() => { if (!focusMessage) { setSeek(''); sought.current = '' } }, [chat.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!seek || !messages.length) return
    const target = messages.find(m => m.id === seek)
    if (target) {
      setSeek('')
      requestAnimationFrame(() => { if (!jumpTo(target)) toast.info(t('msg_pin_not_loaded')) })
      return
    }
    if (sought.current === seek) return
    sought.current = seek
    const id = seek
    const where = chat.id
    void (async () => {
      let more = true
      for (let i = 0; i < SEEK_PAGES && more && sought.current === id && !messenger.messagesOf(where).some(m => m.id === id); i++) more = await messenger.loadOlder(where).catch(() => false)
      if (sought.current === id && !messenger.messagesOf(where).some(m => m.id === id)) { setSeek(s => (s === id ? '' : s)); toast.info(t('msg_pin_not_loaded')) }
    })()
  }, [seek, messages]) // eslint-disable-line react-hooks/exhaustive-deps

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
      case 'request': return <RequestState chat={chat} messenger={messenger} nameOf={nameOf} faceOf={faceOf} compact={compact} workspaceName={workspaceName} />
      case 'waiting': return <WaitingState name={title} compact={compact} onCheck={check}
        you={<PersonAvatar person={me} me={me} size={56} />} them={<ChatAvatar others={chat.others} group={group} me={me} size={56} faceOf={faceOf} />} />
      case 'waiting-device': return <WaitingDeviceState compact={compact} onFind={findDevices} />
      case 'joining': return channel ? <ChannelJoiningState name={channelName} compact={compact} onCheck={check} /> : <JoiningState compact={compact} onCheck={check} />
      case 'hello': return channel
        ? <ChannelStartState name={channelName} topic={chat.x?.topic} compact={compact} onInvite={archived ? undefined : onInvite} joinedLate={joinedLate} />
        : <HelloState name={title} group={group} compact={compact} />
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
    {/* At the very top of a channel someone else started: why earlier messages aren't here. */}
    {joinedLate && !hasOlder && messages.length > 0 && <LateJoinNote />}
  </Box>

  const placeholder = channel ? t('msg_ch_placeholder', { name: channelName }) : t('msg_placeholder', { name: group ? title : nameOf(chat.others[0] ?? '') })

  return <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0 }}>
    {channel && chat.state !== 'request'
      ? <ChannelHeader chat={chat} messenger={messenger} me={me} faceOf={faceOf} onBack={onBack} onDetails={onChannelDetails} onInvite={onInvite} onArchive={onArchive} onLeave={onLeave}
          pinned={<PinnedButton chat={chat} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} onJump={jumpTo} />} />
      : <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, minHeight: 64 }}>
          {onBack && <IconButton onClick={onBack} aria-label={t('back_button')} sx={{ ml: -0.5 }}><ArrowBackIcon /></IconButton>}
          {other ? <PersonTrigger person={other} nameOf={nameOf} focusable={false}><ChatAvatar others={chat.others} group={group} me={me} size={36} faceOf={faceOf} /></PersonTrigger> : <ChatAvatar others={chat.others} group={group} me={me} size={36} faceOf={faceOf} />}
          <Box component="button" type="button" onClick={() => onDetails()} disabled={chat.state === 'request'} sx={{ all: 'unset', cursor: chat.state === 'request' ? 'default' : 'pointer', flex: 1, minWidth: 0, borderRadius: 1, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
            <Stack direction="row" alignItems="center" gap={0.75}>
              <Typography component="h2" variant="subtitle1" fontWeight={700} noWrap sx={titleIsGenerated(chat, nameOf) ? { color: 'text.secondary' } : undefined}>{title}</Typography>
              {other && isAgent(other) && <AgentTag />}
              {chat.muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 15, color: 'text.secondary', flexShrink: 0 }} />}
            </Stack>
            {subtitle && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{subtitle}</Typography>}
          </Box>
          {chat.state !== 'request' && <PinnedButton chat={chat} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} onJump={jumpTo} />}
          {chat.state === 'active' && chat.others.length > 0 && <Button size="small" startIcon={<ArrowUpRightIcon fontSize="small" />} onClick={event => (chat.others.length === 1 ? pay(chat.others[0]) : setPayMenu(event.currentTarget))}
            sx={{ borderRadius: 999, px: 1.75, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>{t('msg_pay')}</Button>}
          <Tooltip title={t('msg_more')}><IconButton onClick={event => threadMenu.openFrom(chat.id, event.currentTarget)} aria-label={t('msg_chat_actions', { name: title })} aria-haspopup="menu" aria-expanded={!!threadMenu.opened || undefined}><EllipsisHorizontalIcon /></IconButton></Tooltip>
          <Menu anchorEl={payMenu} open={!!payMenu} onClose={() => setPayMenu(null)}>
            {chat.others.map(person => <MenuItem key={person} onClick={() => { setPayMenu(null); pay(person) }}>{t('msg_pay_person', { name: nameOf(person) })}</MenuItem>)}
          </Menu>
        </Stack>}
    {/* Someone you haven't saved, one to one: say so, quietly, with Add to contacts (it opens "Name this person"). */}
    {other && !channel && chat.state !== 'request' && !isContact(other) && <NotContactBar person={other} nameOf={nameOf} />}

    {/* Messages: a log (focusable, so the keyboard can scroll it) whose rows render only near the view. With none to show, the chat's state takes the place. */}
    {fullScreen ? <StatePane>{stateScreen(false)}</StatePane> : <Box ref={scroller} role="log" aria-live="off" aria-label={t('msg_conversation_with', { name: title })} aria-busy={loadingOlder || undefined} tabIndex={0} onScroll={onScroll}
      sx={{ flex: 1, overflowY: 'auto', overflowAnchor: 'none', px: { xs: 1.5, sm: 2.5 }, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      <Box sx={{ position: 'relative', width: '100%', height: totalSize }}>
        {virtualizer.getVirtualItems().map(item => {
          const row = item.index > 0 ? rows[item.index - 1] : undefined
          const m = row?.message
          // Only rows on screen read their thread's summary (kept in memory, no loading).
          const info = m ? messenger.threadInfo(chat.id, m.id) : undefined
          const repliedTo = m?.thread && m.alsoChat ? excerpt(byId.get(m.thread) ? shownText(byId.get(m.thread)!, nameOf) : '…', 60) : undefined
          const repliedToPerson = m?.thread && m.alsoChat ? byId.get(m.thread)?.person : undefined
          // flow-root keeps the rows' margins inside them, so the measured height is the real one.
          return <Box key={item.key} data-index={item.index} ref={virtualizer.measureElement} sx={{ position: 'absolute', top: 0, left: 0, width: '100%', display: 'flow-root' }} style={{ transform: `translateY(${item.start}px)` }}>
            {!row || !m ? top : <>
              {row.newDay && <Typography variant="caption" color="text.secondary" component="p" sx={{ textAlign: 'center', my: 2, fontWeight: 600 }}>{dayOf(m.at)}</Typography>}
              <MessageBubble me={me} message={m} first={row.first} last={row.last} group={group} flat={chat.kind === 'channel'} nameOf={nameOf} time={time(m.at)} quoted={m.replyTo ? byId.get(m.replyTo) : undefined}
                repliedTo={repliedTo} repliedToPerson={repliedToPerson} replyCount={info?.count ?? 0} replyLast={info?.lastAt ? t('msg_thread_last', { time: ago(info.lastAt, now, relative) }) : undefined}
                replyFaces={info?.persons.join(',')} replyUnread={info?.unread ?? 0} quick={quick}
                pinnedBy={pinNames.has(m.id) ? (pinNames.get(m.id) === me ? t('msg_you') : nameOf(pinNames.get(m.id)!)) : undefined} agent={isAgent(m.person)} highlight={highlight === m.id} askCard={showsAsk(m, chat, isAgent(m.person))} onAnswerAsk={onAnswerAsk}
                faceOf={faceOf} rowProps={messageMenu.rowProps} openMenu={messageMenu.openFrom} onReact={onReact} onAddReaction={onPicker} onOpenThread={onThread} onPayRequest={onPayRequest} onJumpTo={onJumpTo} />
            </>}
          </Box>
        })}
      </Box>
    </Box>}
    <Box role="status" aria-live="polite" sx={visuallyHidden}>{announcement}</Box>

    {/* Composer, or why there isn't one */}
    {chat.state === 'active' && <Box sx={{ px: 2, pb: 2, pt: 1 }}>
      <LocalResponses responses={commands.responses} onDismiss={commands.dismiss} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} chat={chat} />
      {archived
        ? <ArchivedBanner onUnarchive={admin ? () => onArchive(false) : undefined} />
        : <Composer resetKey={chat.id} placeholder={placeholder} label={t('msg_message_label')} people={chat.persons} me={me} nameOf={nameOf} faceOf={faceOf} onSend={send}
            editing={editingSource} onSaveEdit={saveEdit} onCancelEdit={() => setEditing(null)} onEditLast={editLast}
            onCommand={commands.run} prefill={prefill} onClearBound={() => setBound(null)}
            bound={bound ? { label: t('msg_cmd_bound', { name: bound.own ? t('msg_you') : nameOf(bound.person) }), excerpt: excerpt(byId.get(bound.id) ? shownText(byId.get(bound.id)!, nameOf) : '', 80) } : null} />}
    </Box>}
    {!(channel && chat.state !== 'request') && <RowMenu menu={threadMenu} label={t('msg_chat_actions', { name: title })} items={threadItems} />}
    <RowMenu menu={messageMenu} label={t('msg_message_actions')} items={messageItems} />
    <EmojiPicker open={!!picker} anchorEl={picker?.anchorEl} anchorPosition={picker?.position} onClose={() => setPicker(null)} label={t('msg_emoji_add_reaction')}
      onPick={emoji => { if (picker) onReact(picker.message, emoji) }} />
    <RequestConfirm asking={commands.asking} nameOf={nameOf} onAnswer={send => { void commands.finishAsking(send) }} />
    <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} title={t('msg_delete_title')} body={t('msg_delete_body')} action={t('msg_delete_action')}
      onConfirm={async () => { if (deleting) await messenger.remove(chat.id, deleting.id); setDeleting(null) }} />
  </Box>
}

/**
 * An invitation waiting for an answer: a chat, a workspace or a channel, from someone who isn't
 * a contact (a contact's is accepted at once). Their face, what it is, and Accept / Decline.
 */
function RequestState ({ chat, messenger, nameOf, faceOf, compact, workspaceName }: { chat: ChatSummary; messenger: Messenger; nameOf: (key: string) => string; faceOf: FaceOf; compact: boolean; workspaceName?: string }) {
  const { t } = useTranslation()
  const card = usePersonCard()
  const isContact = useIsContact()
  const [busy, setBusy] = useState(false)
  const from = nameOf(chat.createdBy)
  const act = async (accept: boolean) => {
    setBusy(true)
    try {
      await (accept ? messenger.accept(chat.id) : messenger.decline(chat.id))
      if (accept && requestKind(chat) === 'workspace') askForNameOnce(messenger)
    } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  const what = requestKind(chat)
  const title = what === 'workspace' ? t('msg_ws_request', { name: from, workspace: chat.name ?? '' })
    : what === 'channel' ? (workspaceName ? t('msg_ch_request', { name: from, channel: chat.name ?? '', workspace: workspaceName }) : t('msg_ch_request_short', { name: from, channel: chat.name ?? '' }))
    : chat.name ? t('msg_request_group', { name: from, group: chat.name }) : t('msg_request_dm', { name: from })
  return <EmptyState compact={compact} art={<ChatRequestArt scale={compact ? 0.7 : 1} face={<PersonTrigger person={chat.createdBy} nameOf={nameOf}><PersonAvatar person={chat.createdBy} faceOf={faceOf} size={40} /></PersonTrigger>} />}
    title={title}
    body={t('msg_request_body')}
    extra={<>
      <ChosenNameHint person={chat.createdBy} />
      <InCommonLine person={chat.createdBy} both sx={{ color: 'text.secondary', mt: 0.5 }} />
      <Stack direction="row" gap={1.25} sx={{ width: '100%', maxWidth: 340, mt: 1 }}>
        <Button fullWidth disabled={busy} onClick={() => void act(false)} sx={{ borderRadius: '14px', minHeight: 44, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }}>{t('msg_decline')}</Button>
        <Button fullWidth variant="contained" disabled={busy} onClick={() => void act(true)} sx={{ borderRadius: '14px', minHeight: 44 }}>{t('msg_accept')}</Button>
      </Stack>
      {!isContact(chat.createdBy) && <Button size="small" startIcon={<PersonAddOutlineIcon fontSize="small" />} disabled={busy} onClick={() => card?.name(chat.createdBy)}
        aria-label={t('msg_add_contact_name', { name: from })} sx={{ mt: 1.5, minHeight: 32, borderRadius: 999, px: 1.5, color: 'text.secondary' }}>{t('msg_add_contact')}</Button>}
    </>} />
}
