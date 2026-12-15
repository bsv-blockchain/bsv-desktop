/**
 * "Pinned" in a chat's header, with how many: it opens the chat's pinned messages, newest pin
 * first, each with who wrote it, a line of it and who pinned it. Choosing one takes the chat to it
 * (when it's loaded; a pinned thread reply opens its thread). Each can be unpinned from here.
 * Hidden while nothing is pinned.
 */
import { useEffect, useState } from 'react'
import { Box, Button, ButtonBase, IconButton, Popover, Stack, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { MessagesArt } from '../../../components/art/MessagesArt'
import { CloseIcon, PinOutlineIcon } from '../../../components/icons'
import type { ChatMessage, ChatSummary, Messenger } from '../../../services/messaging/messenger'
import type { Pin } from '../../../services/messaging/spaces'
import { toast } from '../../../utils/toast'
import { excerpt, shownText } from './messagesModel'
import { formatWith, kindOf } from './names'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { friendlyError } from './errors'

export default function PinnedButton ({ chat, messenger, me, nameOf, faceOf, onJump }: {
  chat: ChatSummary; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf
  /** goes to a pinned message; false when it isn't loaded in the chat */
  onJump: (message: ChatMessage) => boolean
}) {
  const { t, i18n } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [items, setItems] = useState<Array<{ pin: Pin; message?: ChatMessage }> | null>(null)
  const pins = chat.pins ?? []
  const key = pins.map(p => p.id).join(',')
  useEffect(() => {
    if (!anchor) return
    let alive = true
    void messenger.pinned(chat.id).then(list => { if (alive) setItems(list) }, () => { if (alive) setItems([]) })
    return () => { alive = false }
  }, [anchor, chat.id, key, messenger])
  useEffect(() => { setAnchor(null); setItems(null) }, [chat.id])
  if (!pins.length) return null
  const date = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' })
  const who = (p: string) => (p === me ? t('msg_you') : nameOf(p))
  const label = t('msg_pinned_count', { count: pins.length })

  return <>
    <Tooltip title={t('msg_pinned_title')}>
      <Button size="small" startIcon={<PinOutlineIcon sx={{ fontSize: 15 }} />} onClick={event => setAnchor(event.currentTarget)} aria-haspopup="dialog" aria-expanded={!!anchor || undefined} aria-label={label}
        sx={{ borderRadius: 999, px: 1.25, minWidth: 0, flexShrink: 0, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, fontVariantNumeric: 'tabular-nums' }}>
        {pins.length}
      </Button>
    </Tooltip>
    <Popover open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { role: 'dialog', 'aria-labelledby': 'msg-pinned-title', sx: { width: 380, maxHeight: 480, borderRadius: 4, display: 'flex', flexDirection: 'column' } } as any }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <Typography id="msg-pinned-title" component="h2" variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{t('msg_pinned_title')}</Typography>
        <IconButton size="small" onClick={() => setAnchor(null)} aria-label={t('sheet_close')}><CloseIcon fontSize="small" /></IconButton>
      </Stack>
      <Box component="ul" sx={{ m: 0, p: 1, pt: 0, overflowY: 'auto' }}>
        {items && items.length === 0 && <EmptyState compact art={<MessagesArt scale={0.55} />} title={t('msg_pinned_empty_title')} body={t('msg_pinned_empty_body')} />}
        {(items ?? []).map(({ pin, message }) => <Box component="li" key={pin.id} sx={{ listStyle: 'none', position: 'relative', '&:hover .pin-x, & .pin-x:focus-visible': { opacity: 1 } }}>
          <ButtonBase onClick={() => {
            if (!message) { toast.info(t('msg_pin_not_loaded')); return }
            if (onJump(message)) setAnchor(null); else toast.info(t('msg_pin_not_loaded'))
          }} sx={{ width: '100%', display: 'flex', alignItems: 'flex-start', gap: 1.25, p: 1, pr: 5, borderRadius: 2.5, textAlign: 'left', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: theme => `3px solid ${theme.tokens.focusRing}`, outlineOffset: -3 } }}>
            {message ? <PersonAvatar person={message.person} me={me} size={28} faceOf={faceOf} /> : <Box sx={{ width: 28, height: 28, borderRadius: '50%', flexShrink: 0, bgcolor: theme => theme.tokens.fillSecondary }} />}
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {message && <Typography variant="caption" fontWeight={700} component="p" sx={message.person !== me && kindOf(nameOf, message.person) === 'generated' ? { color: 'text.secondary' } : undefined}>{who(message.person)}</Typography>}
              <Typography variant="body2" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', ...(!message || message.deleted ? { color: 'text.secondary', fontStyle: 'italic' } : {}) }}>
                {!message ? t('msg_thread_missing_title') : message.deleted ? t('msg_deleted') : message.kind === 'payment' ? t('msg_payment_preview') : excerpt(shownText(message, nameOf) || t('msg_unsupported'), 140)}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>{t('msg_pinned_by', { name: who(pin.by) })} · {formatWith(date, new Date(pin.at))}</Typography>
            </Box>
          </ButtonBase>
          <Tooltip title={t('msg_unpin')}>
            <IconButton className="pin-x" size="small" aria-label={t('msg_unpin')} onClick={() => { void messenger.pin(chat.id, pin.id, false).catch(error => toast.error(friendlyError(error))) }}
              sx={{ position: 'absolute', top: 8, right: 8, opacity: 0, color: 'text.secondary', '@media (hover: none)': { opacity: 1 } }}><CloseIcon sx={{ fontSize: 16 }} /></IconButton>
          </Tooltip>
        </Box>)}
      </Box>
    </Popover>
  </>
}
