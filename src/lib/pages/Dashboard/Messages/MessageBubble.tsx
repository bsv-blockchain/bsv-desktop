/**
 * One message in a chat or a thread: the bubble (formatted text, a payment card, an older quoted
 * reply, or "replied to a thread: …" for a thread reply also sent to the chat), its reaction
 * pills, and under a message with replies the thread summary (faces, "3 replies", "Last reply 5
 * min ago"), which opens the thread.
 *
 * Channels and threads are drawn flat, as Slack does and as the phone app does: everyone on the
 * left, a face, name and time over each group, no bubble. DMs keep bubbles.
 *
 * A pinned message says who pinned it; an edited one says "(edited)" after its time (or after
 * its text, where no time shows); a deleted one is a quiet "This message was deleted", with no
 * reactions or actions. An agent's name has an "Agent" tag. An agent's question to you in your DM
 * with it is a question card (AskCard.tsx) in place of its text, with the same reactions and
 * thread summary under it.
 *
 * On hover or focus: the three most used reactions, Add reaction, Reply in thread and the
 * message's menu (also on right-click). Every prop is a plain value or a stable function, so a
 * bubble that didn't change isn't drawn again as the list scrolls or new messages arrive.
 */
import { memo } from 'react'
import { Box, ButtonBase, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import { ChatbubbleOutlineIcon, EllipsisHorizontalIcon, HappyOutlineIcon, PinOutlineIcon, TrashOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import type { AskChoice, ChatMessage } from '../../../services/messaging/messenger'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { RichText } from './RichText'
import { messageView, reactionPills, reactorNames } from './messagesModel'
import { AgentTag } from './agents'
import { PaymentCardView, RequestCardView } from './CommandCards'
import { AskCardView } from './AskCard'
import { PersonLabel, PersonTrigger, usePersonHue } from './PersonName'

export interface BubbleProps {
  message: ChatMessage
  first: boolean
  last: boolean
  /** a group or channel: names over others' first messages, faces beside them */
  group: boolean
  nameOf: (key: string) => string
  faceOf: FaceOf
  time: string
  me: string
  /** the message an older (quoted) reply quotes */
  quoted?: ChatMessage
  /** a thread reply also sent to the chat: the excerpt of the message it's under */
  repliedTo?: string
  /** who wrote the message it's under (its bar wears their hue) */
  repliedToPerson?: string
  /** the thread under this message */
  replyCount?: number
  /** "Last reply 5 min ago" */
  replyLast?: string
  /** the faces of who replied, comma-separated (a plain value, for memo) */
  replyFaces?: string
  replyUnread?: number
  /** the quick reactions on hover, comma-separated */
  quick: string
  /** in the thread panel: no Reply in thread, no summary */
  inThread?: boolean
  /** Slack-style lines (channels and threads) instead of bubbles */
  flat?: boolean
  /** pinned: who pinned it (their name) */
  pinnedBy?: string
  /** the sender is an agent */
  agent?: boolean
  /** briefly marked (opened from the pinned list) */
  highlight?: boolean
  /** drawn as a question card (askModel `showsAsk`), answered with `onAnswerAsk` */
  askCard?: boolean
  onAnswerAsk?: (m: ChatMessage, choice: AskChoice) => Promise<void>
  /** a payment request to you: Pay */
  onPayRequest: (m: ChatMessage) => void
  /** goes to a message in the chat (a request's payment) */
  onJumpTo: (id: string) => void
  rowProps: (m: ChatMessage) => object
  openMenu: (m: ChatMessage, anchor: HTMLElement) => void
  onReact: (m: ChatMessage, emoji: string) => void
  onAddReaction: (m: ChatMessage, anchor: HTMLElement) => void
  onOpenThread: (parent: string) => void
}

export const MessageBubble = memo(function MessageBubble ({ message: m, first, last, group, nameOf, faceOf, time, me, quoted, repliedTo, repliedToPerson, replyCount = 0, replyLast, replyFaces, replyUnread = 0, quick, inThread, flat, pinnedBy, agent, highlight, askCard, onAnswerAsk, rowProps, openMenu, onReact, onAddReaction, onOpenThread, onPayRequest, onJumpTo }: BubbleProps) {
  const { t } = useTranslation()
  const own = m.own
  const view = messageView(m, false)
  const editedMark = <Typography component="span" variant="caption" color="text.secondary" sx={{ fontSize: 11, ml: 0.5, whiteSpace: 'nowrap', opacity: own && !flat ? 0.75 : 1, color: own && !flat ? 'inherit' : undefined }}>{t('msg_edited')}</Typography>
  const pinLine = pinnedBy && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mb: 0.25, color: 'text.secondary' }}>
    <PinOutlineIcon sx={{ fontSize: 13 }} /><Typography variant="caption" sx={{ fontSize: 11, fontWeight: 600 }}>{t('msg_pinned_by', { name: pinnedBy })}</Typography>
  </Stack>
  const radius = (top: boolean, bottom: boolean) => own
    ? `20px ${top ? 20 : 6}px ${bottom ? 20 : 6}px 20px`
    : `${top ? 20 : 6}px 20px 20px ${bottom ? 20 : 6}px`
  const pills = reactionPills(m.reactions, me)
  const quickList = quick ? quick.split(',') : []
  const faces = replyFaces ? replyFaces.split(',').slice(0, 3) : []
  const action = { width: 28, height: 28, color: 'text.secondary' }
  // A thin bar in the hue of whoever wrote what's quoted or replied to (their face's colour), to
  // tell people apart at a glance. Lines only (channels and threads); never on text.
  const quotedHue = usePersonHue(flat ? quoted?.person : undefined)
  const repliedHue = usePersonHue(flat ? repliedToPerson : undefined)
  /** A face that opens who they are (the name beside it is the keyboard's way in). */
  const face = (size: number) => own ? <PersonAvatar person={m.person} me={me} size={size} faceOf={faceOf} />
    : <PersonTrigger person={m.person} nameOf={nameOf} focusable={false}><PersonAvatar person={m.person} me={me} size={size} faceOf={faceOf} /></PersonTrigger>

  const actions = view.deleted || view.sending ? null : <Stack className="msg-actions" direction="row" alignItems="center" sx={{ flexShrink: 0, opacity: 0, transition: 'opacity 120ms', '@media (hover: none)': { opacity: 1 }, '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}>
    {quickList.slice(0, 3).map(emoji => <IconButton key={emoji} size="small" onClick={() => onReact(m, emoji)} aria-label={t('msg_react_with', { emoji })} sx={{ fontSize: 15, width: 28, height: 28 }}>{emoji}</IconButton>)}
    <Tooltip title={t('msg_emoji_add_reaction')} disableInteractive><IconButton size="small" aria-label={t('msg_emoji_add_reaction')} aria-haspopup="dialog" onClick={event => onAddReaction(m, event.currentTarget)} sx={action}><HappyOutlineIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
    {!inThread && <Tooltip title={t('msg_thread_reply')} disableInteractive><IconButton size="small" aria-label={t('msg_thread_reply')} onClick={() => onOpenThread(m.id)} sx={action}><ChatbubbleOutlineIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>}
    <Tooltip title={t('msg_more')} disableInteractive><IconButton size="small" onClick={event => openMenu(m, event.currentTarget)} aria-label={t('msg_message_actions')} aria-haspopup="menu" sx={action}><EllipsisHorizontalIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
  </Stack>
  const pillRow = !view.deleted && pills.length > 0 && <Stack direction="row" gap={0.5} sx={{ mt: 0.5, flexWrap: 'wrap', justifyContent: own && !flat ? 'flex-end' : 'flex-start' }}>
    {pills.map(p => {
      const who = t('msg_reacted_with', { names: reactorNames(p.people, me, nameOf, t('msg_you')), emoji: p.emoji })
      return <Tooltip key={p.emoji} title={who} disableInteractive>
        <ButtonBase onClick={() => onReact(m, p.emoji)} aria-pressed={p.mine} aria-label={who}
          sx={{ gap: 0.5, px: 0.875, height: 26, borderRadius: 999, fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums', border: '1px solid',
            borderColor: theme => (p.mine ? theme.tokens.info : 'transparent'),
            bgcolor: theme => (p.mine ? alpha(theme.tokens.info, 0.12) : theme.tokens.fillSecondary),
            color: p.mine ? 'text.primary' : 'text.secondary',
            '&:hover': { borderColor: theme => (p.mine ? theme.tokens.info : theme.tokens.separator) },
            '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 1 } }}>
          <Box component="span" aria-hidden sx={{ fontSize: 15, lineHeight: 1 }}>{p.emoji}</Box>
          <Box component="span" aria-hidden>{p.count}</Box>
        </ButtonBase>
      </Tooltip>
    })}
    <Tooltip title={t('msg_emoji_add_reaction')} disableInteractive>
      <ButtonBase aria-label={t('msg_emoji_add_reaction')} aria-haspopup="dialog" onClick={event => onAddReaction(m, event.currentTarget)}
        sx={{ width: 32, height: 26, borderRadius: 999, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
        <HappyOutlineIcon sx={{ fontSize: 16 }} />
      </ButtonBase>
    </Tooltip>
  </Stack>
  const summary = !inThread && replyCount > 0 && <ButtonBase onClick={() => onOpenThread(m.id)} aria-label={`${t('msg_thread_replies', { count: replyCount })}${replyLast ? `, ${replyLast}` : ''}`}
    sx={{ mt: 0.5, gap: 1, px: 0.75, py: 0.5, ml: flat ? -0.75 : 0, borderRadius: 2, maxWidth: '100%', justifyContent: 'flex-start', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&:hover .thread-last': { display: 'none' }, '&:hover .thread-view': { display: 'inline' }, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
    <Stack direction="row" aria-hidden sx={{ '& > *:not(:first-of-type)': { ml: -0.75 } }}>
      {faces.map(person => <Box key={person} sx={{ borderRadius: '50%', display: 'flex', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}` }}><PersonAvatar person={person} me={me} size={20} faceOf={faceOf} /></Box>)}
    </Stack>
    <Typography variant="caption" fontWeight={700} sx={{ color: theme => theme.tokens.info, whiteSpace: 'nowrap' }}>{t('msg_thread_replies', { count: replyCount })}</Typography>
    {replyUnread > 0 && <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: theme => theme.tokens.info, flexShrink: 0 }} />}
    {replyLast && <Typography className="thread-last" variant="caption" color="text.secondary" noWrap>{replyLast}</Typography>}
    <Typography className="thread-view" variant="caption" color="text.secondary" noWrap sx={{ display: 'none' }}>{t('msg_thread_view')}</Typography>
  </ButtonBase>
  const repliedLine = repliedTo !== undefined && m.thread && <Box component="button" type="button" onClick={() => onOpenThread(m.thread!)}
    sx={{ all: 'unset', boxSizing: 'border-box', display: 'block', cursor: 'pointer', mb: 0.25, fontSize: 12, color: 'text.secondary', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderRadius: 0.5,
      ...(repliedHue && { pl: 1, borderLeft: `2px solid ${repliedHue}`, borderRadius: 0 }),
      '&:hover': { color: 'text.primary', textDecoration: 'underline' }, '&:focus-visible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
    {t('msg_thread_replied_to', { excerpt: repliedTo })}
  </Box>
  /** A payment, request or question card (deleted ones read as deleted text instead). */
  const card = (r: number | string) => {
    if (view.deleted) return null
    const shape = typeof r === 'number' ? `${r}px` : r
    if (askCard && m.ask && onAnswerAsk) return <AskCardView m={m} me={me} nameOf={nameOf} radius={shape} onAnswer={onAnswerAsk} />
    if (m.kind === 'payment' && m.payment) return <PaymentCardView m={m} me={me} nameOf={nameOf} faceOf={faceOf} radius={shape} />
    if (m.kind === 'request' && m.request) return <RequestCardView m={m} me={me} nameOf={nameOf} faceOf={faceOf} radius={shape} onPay={onPayRequest} onOpenPayment={onJumpTo} />
    return null
  }
  /** `markInline`: "(edited)" goes after the text, where no time shows for this message. */
  const body = (markInline: boolean) => view.deleted
    ? <Stack direction="row" alignItems="center" gap={0.75} sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
        <TrashOutlineIcon aria-hidden sx={{ fontSize: 14 }} /><Typography variant="body2" component="p" sx={{ color: 'inherit' }}>{t('msg_deleted')}</Typography>
      </Stack>
    : m.markdown
      ? <>{<RichText source={m.markdown} nameOf={nameOf} me={me} inverted={own && !flat} />}{view.edited && markInline && editedMark}</>
      : <Typography variant="body2" component="p" sx={{ color: 'inherit' }}>{m.body || t('msg_unsupported')}{view.edited && markInline && editedMark}</Typography>

  if (flat) {
    return <Box {...(view.deleted || view.sending ? {} : rowProps(m))} sx={{ position: 'relative', display: 'flex', gap: 1.5, px: 1.5, py: first ? 0.75 : 0.25, mt: first ? 1 : 0, mx: -1.5, borderRadius: 2,
      bgcolor: theme => (highlight ? alpha(theme.tokens.info, 0.12) : pinnedBy ? alpha(theme.tokens.warning, 0.06) : 'transparent'), transition: 'background-color 400ms',
      '&:hover': { bgcolor: theme => theme.tokens.fillTertiary },
      '&:hover .msg-float, &:focus-within .msg-float, & .msg-float:has([aria-expanded="true"])': { opacity: 1, pointerEvents: 'auto' },
      '& .msg-actions': { opacity: 1 } }}>
      <Box sx={{ width: 36, flexShrink: 0 }}>{first && face(36)}</Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {first && <Stack direction="row" alignItems="baseline" gap={1} sx={{ mb: 0.125 }}>
          <PersonLabel person={m.person} self={own} nameOf={nameOf} interactive variant="body2" fontWeight={700} />
          {agent && !own && <AgentTag />}
          <Typography variant="caption" color={m.failed ? 'warning.main' : 'text.secondary'} sx={{ fontSize: 11, flexShrink: 0 }}>{m.failed ? t('msg_not_delivered') : view.sending ? t('msg_sending') : time}{view.edited && <Box component="span" sx={{ ml: 0.5 }}>{t('msg_edited')}</Box>}</Typography>
          {m.failed && <WarningOutlineIcon sx={{ fontSize: 13, color: 'warning.main', alignSelf: 'center' }} />}
        </Stack>}
        {pinLine}
        {repliedLine}
        {quoted && <Box sx={{ mb: 0.5, pl: 1, borderLeft: '2px solid', borderColor: quotedHue ?? 'divider', color: 'text.secondary' }}>
          <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>{quoted.own ? t('msg_you') : nameOf(quoted.person)}</Typography>
          <Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{quoted.body}</Typography>
        </Box>}
        {card(12) ?? <Box sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body(!first)}</Box>}
        {!first && m.failed && <Typography variant="caption" color="warning.main" sx={{ fontSize: 11 }}>{t('msg_not_delivered')}</Typography>}
        {pillRow}
        {summary}
      </Box>
      {actions && <Box className="msg-float" sx={{ position: 'absolute', top: -14, right: 8, zIndex: 1, px: 0.25, borderRadius: 2, bgcolor: 'background.paper', boxShadow: theme => `0 0 0 1px ${theme.tokens.separator}, 0 4px 12px rgba(0,0,0,0.25)`,
        opacity: 0, pointerEvents: 'none', '@media (hover: none)': { position: 'static', opacity: 1, pointerEvents: 'auto', boxShadow: 'none', bgcolor: 'transparent' } }}>
        {actions}
      </Box>}
    </Box>
  }

  return <Stack direction="row" justifyContent={own ? 'flex-end' : 'flex-start'} gap={1} {...(view.deleted || view.sending ? {} : rowProps(m))} sx={{ mt: first ? 1.5 : 0.25, '&:hover .msg-actions, &:focus-within .msg-actions, & .msg-actions:has([aria-expanded="true"])': { opacity: 1 } }}>
    {!own && group && <Box sx={{ width: 28, flexShrink: 0, alignSelf: 'flex-start', mt: first ? 2.5 : 0 }}>{first && face(28)}</Box>}
    <Box sx={{ maxWidth: inThread ? '86%' : 'min(72%, 560px)', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: own ? 'flex-end' : 'flex-start' }}>
      {first && !own && group && <Stack direction="row" alignItems="center" gap={0.5} sx={{ ml: 1.5, mb: 0.25 }}><PersonLabel person={m.person} nameOf={nameOf} interactive variant="caption" color="text.secondary" fontWeight={600} />{agent && <AgentTag />}</Stack>}
      {pinLine && <Box sx={{ mx: 1 }}>{pinLine}</Box>}
      <Stack direction={own ? 'row-reverse' : 'row'} alignItems="center" gap={0.5} sx={{ maxWidth: '100%' }}>
        {card(radius(first, last)) ?? <Box sx={{
              minWidth: 0, px: 1.75, py: 1, borderRadius: radius(first, last), whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
              bgcolor: theme => view.deleted ? 'transparent' : own ? theme.palette.text.primary : theme.tokens.fillSecondary,
              color: own && !view.deleted ? 'background.default' : 'text.primary',
              ...(view.deleted && { border: '1px dashed', borderColor: 'divider' }),
              ...(highlight && { outline: theme => `2px solid ${theme.tokens.info}`, outlineOffset: 2 }),
            }}>
              {repliedTo !== undefined && m.thread && <Box component="button" type="button" onClick={() => onOpenThread(m.thread!)}
                sx={{ all: 'unset', display: 'block', cursor: 'pointer', mb: 0.5, fontSize: 12, opacity: 0.8, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderRadius: 0.5,
                  '&:hover': { opacity: 1, textDecoration: 'underline' }, '&:focus-visible': { outline: theme => `2px solid ${theme.tokens.focusRing}` } }}>
                {t('msg_thread_replied_to', { excerpt: repliedTo })}
              </Box>}
              {quoted && <Box sx={{ mb: 0.75, pl: 1, borderLeft: '2px solid', borderColor: 'currentColor', opacity: 0.75 }}>
                <Typography variant="caption" fontWeight={700} sx={{ display: 'block' }}>{quoted.own ? t('msg_you') : nameOf(quoted.person)}</Typography>
                <Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{quoted.body}</Typography>
              </Box>}
              {body(!last)}
            </Box>}
        {actions}
      </Stack>

      {pillRow}

      {summary}

      {last && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.25, mx: 1 }}>
        {m.failed && <WarningOutlineIcon sx={{ fontSize: 13, color: 'warning.main' }} />}
        <Typography variant="caption" color={m.failed ? 'warning.main' : 'text.secondary'} sx={{ fontSize: 11 }}>{m.failed ? t('msg_not_delivered') : view.sending ? t('msg_sending') : time}{view.edited && <Box component="span" sx={{ ml: 0.5 }}>{t('msg_edited')}</Box>}</Typography>
      </Stack>}
    </Box>
  </Stack>
})

