/**
 * Threads: the threads this profile follows (it wrote the message, replied, or was mentioned, or
 * chose Follow thread), grouped by chat, those with unread replies first. Each shows the message
 * it's under, who replied, how many replies and when the last came; it opens the chat with the
 * thread beside it.
 */
import { useEffect, useMemo, useState } from 'react'
import { Box, ButtonBase, IconButton, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { ArrowBackIcon, ChatbubblesOutlineIcon, LockClosedOutlineIcon } from '../../../components/icons'
import type { ChatMessage, ChatSummary, Messenger, ThreadSummary } from '../../../services/messaging/messenger'
import { useMessages } from '../../../services/messaging/messagingStore'
import { HashIcon } from './messageIcons'
import { ago, excerpt, groupThreads, shownText } from './messagesModel'
import { chatTitle, kindOf, titleIsGenerated } from './names'
import { ChatAvatar, PersonAvatar, type FaceOf } from './PersonAvatar'
import { StatePane, ThreadsEmptyState } from './StateScreens'
import { useNow } from './useNow'

export default function ThreadsView ({ messenger, nameOf, faceOf, onOpen, onBack }: { messenger: Messenger; nameOf: (key: string) => string; faceOf: FaceOf; onOpen: (chat: string, parent: string) => void; onBack?: () => void }) {
  const { t, i18n } = useTranslation()
  const { snapshot } = useMessages()
  const now = useNow(60_000)
  const relative = useMemo(() => new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto', style: 'short' }), [i18n.language])
  const groups = useMemo(() => groupThreads(snapshot.threads), [snapshot.threads])
  const chats = useMemo(() => new Map(snapshot.chats.map(c => [c.id, c])), [snapshot.chats])
  const me = snapshot.me?.w ?? ''

  return <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0 }}>
    <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, minHeight: 64 }}>
      {onBack && <IconButton onClick={onBack} aria-label={t('back_button')} sx={{ ml: -0.5 }}><ArrowBackIcon /></IconButton>}
      <ChatbubblesOutlineIcon aria-hidden sx={{ fontSize: 20 }} />
      <Typography component="h2" variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{t('msg_threads')}</Typography>
      {snapshot.threadUnread > 0 && <Typography variant="caption" color="text.secondary">{t('msg_unread_count', { count: snapshot.threadUnread })}</Typography>}
    </Stack>
    {groups.length === 0
      ? <StatePane><ThreadsEmptyState /></StatePane>
      : <Box sx={{ flex: 1, overflowY: 'auto', px: 2, py: 1.5 }}>
          {groups.map(g => {
            const chat = chats.get(g.chat)
            if (!chat) return null
            const channel = chat.kind === 'channel'
            const title = channel ? chat.x?.name ?? chat.name ?? '' : chatTitle(chat, nameOf, t('msg_just_you'))
            return <Box key={g.chat} component="section" aria-label={channel ? `#${title}` : title} sx={{ mb: 2.5 }}>
              <Stack direction="row" alignItems="center" gap={0.75} sx={{ mb: 1, px: 0.5 }}>
                {channel
                  ? (chat.x?.private ? <LockClosedOutlineIcon aria-hidden sx={{ fontSize: 15 }} /> : <HashIcon aria-hidden sx={{ fontSize: 16 }} />)
                  : <ChatAvatar others={chat.others} group={chat.others.length > 1 || !!chat.name} me={me} size={20} faceOf={faceOf} />}
                <Typography component="h3" variant="body2" fontWeight={700} noWrap sx={!channel && titleIsGenerated(chat, nameOf) ? { color: 'text.secondary' } : undefined}>{title}</Typography>
              </Stack>
              <Stack gap={1}>
                {g.threads.map(thread => <ThreadCard key={thread.parent} thread={thread} chat={chat} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf}
                  last={thread.lastAt ? t('msg_thread_last', { time: ago(thread.lastAt, now, relative) }) : ''} onOpen={() => onOpen(thread.chat, thread.parent)} />)}
              </Stack>
            </Box>
          })}
        </Box>}
  </Box>
}

/** The message a thread is under: from the loaded chat when it's there, else read once. */
function useParent (messenger: Messenger, chat: string, parent: string): ChatMessage | undefined | null {
  const loaded = messenger.messagesOf(chat).find(m => m.id === parent)
  const [read, setRead] = useState<ChatMessage | null | undefined>(undefined)
  useEffect(() => {
    if (loaded) return
    let alive = true
    void messenger.thread(chat, parent).then(r => { if (alive) setRead(r.parent ?? null) }, () => { if (alive) setRead(null) })
    return () => { alive = false }
  }, [messenger, chat, parent, !!loaded]) // eslint-disable-line react-hooks/exhaustive-deps
  return loaded ?? read
}

function ThreadCard ({ thread, chat, messenger, me, nameOf, faceOf, last, onOpen }: { thread: ThreadSummary; chat: ChatSummary; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf; last: string; onOpen: () => void }) {
  const { t } = useTranslation()
  const parent = useParent(messenger, chat.id, thread.parent)
  const author = parent ? (parent.person === me ? t('msg_you') : nameOf(parent.person)) : ''
  const text = parent ? excerpt(parent.kind === 'payment' ? t('msg_payment_preview') : shownText(parent, nameOf) || t('msg_unsupported'), 160) : parent === null ? t('msg_thread_missing_title') : '…'
  const unread = thread.unread > 0 && !chat.muted
  return <ButtonBase onClick={onOpen} aria-label={[author, text, t('msg_thread_replies', { count: thread.count }), last, unread ? t('msg_unread_count', { count: thread.unread }) : ''].filter(Boolean).join(', ')}
    sx={{ display: 'block', width: '100%', textAlign: 'left', p: 1.5, borderRadius: 3, border: '1px solid', borderColor: theme => (unread ? theme.tokens.separator : theme.tokens.hairline),
      bgcolor: theme => (unread ? theme.tokens.fillTertiary : 'transparent'), '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
    <Stack direction="row" gap={1.25} alignItems="flex-start">
      {parent ? <PersonAvatar person={parent.person} me={me} size={28} faceOf={faceOf} /> : <Box sx={{ width: 28, height: 28, borderRadius: '50%', flexShrink: 0, bgcolor: theme => theme.tokens.fillSecondary }} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {author && <Typography variant="caption" fontWeight={700} sx={{ display: 'block', ...(parent && parent.person !== me && kindOf(nameOf, parent.person) === 'generated' && { color: 'text.secondary' }) }}>{author}</Typography>}
        <Typography variant="body2" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontWeight: unread ? 600 : 400 }}>{text}</Typography>
        <Stack direction="row" alignItems="center" gap={1} sx={{ mt: 0.75 }}>
          <Stack direction="row" aria-hidden sx={{ '& > *:not(:first-of-type)': { ml: -0.75 } }}>
            {thread.persons.slice(0, 3).map(p => <Box key={p} sx={{ borderRadius: '50%', display: 'flex', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}` }}><PersonAvatar person={p} me={me} size={18} faceOf={faceOf} /></Box>)}
          </Stack>
          <Typography variant="caption" fontWeight={700} sx={{ color: theme => theme.tokens.info }}>{t('msg_thread_replies', { count: thread.count })}</Typography>
          {last && <Typography variant="caption" color="text.secondary" noWrap sx={{ flex: 1 }}>{last}</Typography>}
          {unread && <Box component="span" aria-hidden sx={{ minWidth: 20, height: 20, px: 0.75, borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, bgcolor: 'text.primary', color: 'background.default' }}>{thread.unread}</Box>}
        </Stack>
      </Box>
    </Stack>
  </ButtonBase>
}
