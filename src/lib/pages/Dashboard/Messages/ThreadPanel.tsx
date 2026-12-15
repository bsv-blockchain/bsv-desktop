/**
 * A thread, in the panel on the right of the chat (or in its place on a narrow window): the
 * message it's under, "3 replies", the replies, and a composer whose box also sends the reply to
 * the chat ("Also send to #channel"). Its menu follows or unfollows the thread. Replies count as
 * read while the thread is open (`markThreadRead`).
 *
 * Its messages come from `thread()` (which reads the chat's stored history if they aren't loaded),
 * read again only when this chat's messages or threads change (not on every change in another
 * chat); new replies from others are read out politely.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Box, Checkbox, Divider, FormControlLabel, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { MessagesArt } from '../../../components/art/MessagesArt'
import { ArrowBackIcon, CloseIcon, CopyOutlineIcon, EllipsisHorizontalIcon, HappyOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PencilOutlineIcon, PinOutlineIcon, TrashOutlineIcon } from '../../../components/icons'
import type { AskChoice, ChatMessage, ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { useMessages } from '../../../services/messaging/messagingStore'
import { toast } from '../../../utils/toast'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import Composer from './Composer'
import { EmojiPicker } from './EmojiPicker'
import { MessageBubble } from './MessageBubble'
import { chatTitle, formatWith } from './names'
import { ArchivedBanner } from './StateScreens'
import type { PickerAt } from './Thread'
import type { FaceOf } from './PersonAvatar'
import { useFrequentEmoji } from './useFrequentEmoji'
import { useIsAgent } from './agents'
import ConfirmDialog from './ConfirmDialog'
import { LocalResponses, RequestConfirm, useChatCommands } from './ChatCommands'
import { ArrowUpRightIcon } from '../../../components/icons/moneyArrows'
import { editSource, lastEditable, messageView } from './messagesModel'
import { useChangeCount } from './useChangeCount'
import { friendlyError } from './errors'
import { sendAskAnswer } from './AskCard'
import { showsAsk } from './askModel'

export default function ThreadPanel ({ chat, parent, messenger, nameOf, faceOf, onClose, back }: {
  chat: ChatSummary
  parent: string
  messenger: Messenger
  nameOf: (key: string) => string
  faceOf: FaceOf
  onClose: () => void
  /** on a narrow window the panel stands in for the chat: a back arrow instead of a close button */
  back?: boolean
}) {
  const { t, i18n } = useTranslation()
  const { snapshot } = useMessages()
  const { frequent, note } = useFrequentEmoji()
  const [data, setData] = useState<{ key: string; parent?: ChatMessage; replies: ChatMessage[] } | null>(null)
  const [alsoChat, setAlsoChat] = useState(false)
  const [picker, setPicker] = useState<PickerAt | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  /** a reply picked for /tip (Tip in its menu); otherwise commands apply to the message the thread is under */
  const [picked, setPicked] = useState<ChatMessage | null>(null)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null)
  const [deleting, setDeleting] = useState<ChatMessage | null>(null)
  const isAgent = useIsAgent()
  const [announcement, setAnnouncement] = useState('')
  const panelMenu = useRowMenu<string>()
  const messageMenu = useRowMenu<ChatMessage>()
  const scroller = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const key = `${chat.id}|${parent}`
  const me = snapshot.me?.w ?? ''
  const channel = chat.kind === 'channel'
  const where = channel ? `#${chat.x?.name ?? chat.name ?? ''}` : chatTitle(chat, nameOf, t('msg_just_you'))
  const info = messenger.threadInfo(chat.id, parent)
  const group = channel || chat.others.length > 1 || !!chat.name
  const quick = frequent.slice(0, 3).join(',')

  useEffect(() => { setAlsoChat(false); setAnnouncement(''); setEditing(null); setDeleting(null); setPicked(null); pinned.current = true }, [key])
  // Read again as this chat changes (a new reply, a reaction): from memory when loaded, from the
  // stored history otherwise. The core hands back the same lists until the chat changes, so other
  // chats' traffic doesn't read it again. One read at a time; changes meanwhile trigger one more after it.
  const version = useChangeCount([messenger.messagesOf(chat.id), messenger.threadsOf(chat.id)])
  const reading = useRef<{ key: string; busy: boolean; again: boolean }>({ key: '', busy: false, again: false })
  useEffect(() => {
    const state = reading.current
    if (state.key !== key) { state.key = key; state.busy = false; state.again = false }
    if (state.busy) { state.again = true; return }
    const read = () => {
      state.busy = true
      state.again = false
      void messenger.thread(chat.id, parent).then(result => { if (reading.current.key === key) setData({ key, ...result }) }, error => console.warn('[Messages] thread:', error))
        .finally(() => { if (reading.current.key !== key) return; state.busy = false; if (state.again) read() })
    }
    read()
  }, [messenger, key, version]) // eslint-disable-line react-hooks/exhaustive-deps
  // Open and showing: its replies count as read.
  useEffect(() => { if (info.unread > 0) void messenger.markThreadRead(chat.id, parent) }, [info.unread, chat.id, parent, messenger])

  const shown = data?.key === key ? data : null
  const replies = shown?.replies ?? []

  // Stay at the bottom as replies come in (unless scrolled up).
  useEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [replies.length, shown?.parent?.id])
  const newest = useRef<{ key: string; id?: string }>({ key: '' })
  useEffect(() => {
    const latest = replies[replies.length - 1]
    const before = newest.current
    newest.current = { key, id: latest?.id }
    if (!latest || before.key !== key || !before.id || before.id === latest.id || latest.own) return
    setAnnouncement(t('msg_new_from', { name: nameOf(latest.person), body: latest.body || t('msg_unsupported') }))
  }, [replies]) // eslint-disable-line react-hooks/exhaustive-deps

  const formats = useMemo(() => ({
    full: new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
    time: new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }),
  }), [i18n.language])

  const actions = useRef({ react: (_m: ChatMessage, _e: string) => {}, picker: (_m: ChatMessage, _a: HTMLElement) => {} })
  actions.current = {
    react: (m, emoji) => { note(emoji); void messenger.react(chat.id, m.id, emoji).catch(error => toast.error(friendlyError(error))) },
    picker: (m, anchorEl) => setPicker({ message: m, anchorEl }),
  }
  const onReact = useCallback((m: ChatMessage, emoji: string) => actions.current.react(m, emoji), [])
  const onPicker = useCallback((m: ChatMessage, anchor: HTMLElement) => actions.current.picker(m, anchor), [])
  const onAnswerAsk = useCallback((m: ChatMessage, choice: AskChoice) => sendAskAnswer(messenger, m, me, choice), [messenger, me])
  const noThread = useCallback(() => {}, [])
  const boundMessage = picked ?? shown?.parent
  const commands = useChatCommands({ chat, messenger, me, nameOf, bound: boundMessage ? { id: boundMessage.id, person: boundMessage.person, own: boundMessage.own, request: boundMessage.request } : null })
  const payRef = useRef(commands.payRequest)
  payRef.current = commands.payRequest
  const onPayRequest = useCallback((m: ChatMessage) => payRef.current(m), [])
  const onJumpTo = useCallback((id: string) => { if (!replies.some(r => r.id === id) && shown?.parent?.id !== id) toast.info(t('msg_pin_not_loaded')) }, [replies, shown?.parent?.id, t])

  const send = useCallback(async (text: string) => {
    pinned.current = true
    await messenger.send(chat.id, text, { thread: parent, ...(alsoChat ? { alsoChat: true } : {}) })
    // Following happens in the core when you reply; the box resets for the next reply.
    setAlsoChat(false)
  }, [messenger, chat.id, parent, alsoChat])

  const follow = (on: boolean) => { void messenger.followThread(chat.id, parent, on).catch(error => toast.error(friendlyError(error))) }
  const panelItems = (): RowMenuItem[] => [
    info.followed
      ? { label: t('msg_thread_unfollow'), icon: <NotificationsOffOutlineIcon />, onClick: () => follow(false) }
      : { label: t('msg_thread_follow'), icon: <NotificationsOutlineIcon />, onClick: () => follow(true) },
    ...(shown?.parent?.kind === 'text' && shown.parent.body ? [{ label: t('msg_copy_text'), icon: <CopyOutlineIcon />, copy: () => shown.parent!.body }] : []),
  ]
  const admin = !!chat.x?.admins.includes(me)
  const messageItems = (m: ChatMessage): RowMenuItem[] => {
    const at = messageMenu.opened
    const view = messageView(m, admin)
    // Deleted, or still on its way (no real id yet): nothing to do to it.
    if (view.deleted || view.sending) return []
    const pinnedHere = !!chat.pins?.some(p => p.id === m.id)
    return [
      ...frequent.slice(0, 5).map(emoji => ({ label: t('msg_react_with', { emoji }), icon: <Box component="span" aria-hidden sx={{ fontSize: 16, lineHeight: 1 }}>{emoji}</Box>, onClick: () => onReact(m, emoji) })),
      { label: t('msg_emoji_add_reaction'), icon: <HappyOutlineIcon />, dividerAfter: true, onClick: () => setPicker({ message: m, anchorEl: at?.anchorEl?.isConnected ? at.anchorEl : undefined, position: at?.position }) },
      { label: pinnedHere ? t('msg_unpin') : t('msg_pin'), icon: <PinOutlineIcon />, onClick: () => { void messenger.pin(chat.id, m.id, !pinnedHere).catch(error => toast.error(friendlyError(error))) } },
      ...(!m.own && chat.state === 'active' && !chat.x?.archived ? [{ label: t('msg_cmd_tip'), icon: <ArrowUpRightIcon />, onClick: () => { setPicked(m); setPrefill(p => ({ text: '/tip ', n: (p?.n ?? 0) + 1 })) } }] : []),
      ...(view.canCancel ? [{ label: t('msg_cancel_request'), icon: <CloseIcon />, onClick: () => { void messenger.cancelRequest(chat.id, m.id).catch(error => toast.error(friendlyError(error))) } }] : []),
      ...(m.kind === 'text' && m.body ? [{ label: t('msg_copy_text'), icon: <CopyOutlineIcon />, copy: () => m.body, dividerAfter: view.canEdit }] : []),
      ...(view.canEdit ? [{ label: t('msg_edit'), icon: <PencilOutlineIcon />, onClick: () => setEditing(m) }] : []),
      ...(view.canDelete ? [{ label: t('msg_delete'), icon: <TrashOutlineIcon />, danger: true, onClick: () => setDeleting(m) }] : []),
    ]
  }
  const pinNames = new Map((chat.pins ?? []).map(p => [p.id, p.by]))
  const editingSource = useMemo(() => (editing ? { id: editing.id, ...editSource(editing, nameOf) } : null), [editing?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const saveEdit = async (id: string, text: string) => {
    const target = editing
    if (!text) { setEditing(null); if (target) setDeleting(target); return }
    await messenger.edit(chat.id, id, text)
    setEditing(null)
  }
  // ↑ edits your last reply here (or the message the thread is under, when it's yours and there are none).
  const editLast = () => { const m = lastEditable(shown ? [...(shown.parent ? [shown.parent] : []), ...shown.replies] : []); if (m) setEditing(m) }

  const bubble = (m: ChatMessage, first: boolean) => <MessageBubble key={m.id} me={me} message={m} first={first} last group={group} flat nameOf={nameOf} faceOf={faceOf}
    time={formatWith(first ? formats.full : formats.time, new Date(m.at))} quick={quick} inThread agent={isAgent(m.person)} askCard={showsAsk(m, chat, isAgent(m.person))} onAnswerAsk={onAnswerAsk}
    pinnedBy={pinNames.has(m.id) ? (pinNames.get(m.id) === me ? t('msg_you') : nameOf(pinNames.get(m.id)!)) : undefined}
    rowProps={messageMenu.rowProps} openMenu={messageMenu.openFrom} onReact={onReact} onAddReaction={onPicker} onOpenThread={noThread} onPayRequest={onPayRequest} onJumpTo={onJumpTo} />

  return <Box component="section" aria-label={t('msg_thread_title')} sx={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, minHeight: 64 }}>
      {back && <IconButton onClick={onClose} aria-label={t('back_button')} sx={{ ml: -0.5 }}><ArrowBackIcon /></IconButton>}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="h2" variant="subtitle1" fontWeight={700} noWrap>{t('msg_thread_title')}</Typography>
        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{where}</Typography>
      </Box>
      <Tooltip title={t('msg_more')}><IconButton onClick={event => panelMenu.openFrom(parent, event.currentTarget)} aria-label={t('msg_thread_actions')} aria-haspopup="menu" aria-expanded={!!panelMenu.opened || undefined}><EllipsisHorizontalIcon /></IconButton></Tooltip>
      {!back && <Tooltip title={t('msg_thread_close')}><IconButton onClick={onClose} aria-label={t('msg_thread_close')} sx={{ mr: -0.5 }}><CloseIcon /></IconButton></Tooltip>}
    </Stack>

    <Box ref={scroller} role="log" aria-live="off" aria-label={t('msg_thread_title')} tabIndex={0}
      onScroll={() => { const el = scroller.current; if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}
      sx={{ flex: 1, overflowY: 'auto', px: 2, pb: 2, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
      {shown && !shown.parent && <EmptyState compact art={<MessagesArt scale={0.7} />} title={t('msg_thread_missing_title')} body={t('msg_thread_missing_body')} />}
      {shown?.parent && <>
        {bubble(shown.parent, true)}
        <Divider textAlign="left" sx={{ my: 1.5, '&::before': { width: 0 }, '& .MuiDivider-wrapper': { pl: 0 } }}>
          <Typography variant="caption" color="text.secondary" fontWeight={600}>{t('msg_thread_replies', { count: replies.length })}</Typography>
        </Divider>
        {replies.map((m, index) => bubble(m, index === 0 || replies[index - 1].person !== m.person || Date.parse(m.at) - Date.parse(replies[index - 1].at) > 5 * 60_000))}
      </>}
    </Box>
    <Box role="status" aria-live="polite" sx={visuallyHidden}>{announcement}</Box>

    {chat.state === 'active' && shown?.parent && <Box sx={{ px: 2, pb: 2, pt: 1 }}>
      <LocalResponses responses={commands.responses} onDismiss={commands.dismiss} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} chat={chat} />
      {chat.x?.archived
        ? <ArchivedBanner />
        : <Composer resetKey={key} autoFocus placeholder={t('msg_thread_placeholder')} label={t('msg_thread_placeholder')} people={chat.persons} me={me} nameOf={nameOf} faceOf={faceOf} onSend={send}
            editing={editingSource} onSaveEdit={saveEdit} onCancelEdit={() => setEditing(null)} onEditLast={editLast}
            onCommand={commands.run} prefill={prefill} onClearBound={() => setPicked(null)}
            bound={picked ? { label: t('msg_cmd_bound', { name: nameOf(picked.person) }), excerpt: picked.body.slice(0, 80) } : null}
            footer={<FormControlLabel control={<Checkbox size="small" checked={alsoChat} onChange={event => setAlsoChat(event.target.checked)} />}
              label={<Typography variant="caption" color="text.secondary">{channel ? t('msg_thread_also_channel', { name: chat.x?.name ?? chat.name ?? '' }) : t('msg_thread_also_chat')}</Typography>}
              sx={{ ml: 0, mr: 0 }} />} />}
    </Box>}
    <RowMenu menu={panelMenu} label={t('msg_thread_actions')} items={panelItems} />
    <RowMenu menu={messageMenu} label={t('msg_message_actions')} items={messageItems} />
    <EmojiPicker open={!!picker} anchorEl={picker?.anchorEl} anchorPosition={picker?.position} onClose={() => setPicker(null)} label={t('msg_emoji_add_reaction')}
      onPick={emoji => { if (picker) onReact(picker.message, emoji) }} />
    <RequestConfirm asking={commands.asking} nameOf={nameOf} onAnswer={send => { void commands.finishAsking(send) }} />
    <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} title={t('msg_delete_title')} body={t('msg_delete_body')} action={t('msg_delete_action')}
      onConfirm={async () => { if (deleting) await messenger.remove(chat.id, deleting.id); setDeleting(null) }} />
  </Box>
}
