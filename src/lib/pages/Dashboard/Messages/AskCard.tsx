/**
 * A question card: an agent asking its owner, in their one-to-one DM (askModel.ts decides when
 * it's drawn and what it offers). Sparkles and "Ann's agent asks" over the question's own lines
 * (formatted, so a command reads in a code block), a quiet line under it ("Expires in 3 days", or
 * how it was decided), and the app's own buttons for its kind.
 *
 * The buttons send what a person would: ✅ or ❌ as a reaction (your other one taken away first),
 * or "always" as a reply in the thread under it, which asks first. After an answer the card says
 * it's waiting for the agent, with "Change answer" while it still is. The card re-reads the time
 * on its own, so it says "Expired" once the time is up even if nothing else changes.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Box, Button, ButtonBase, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { CheckmarkCircleIcon, CloseCircleIcon, HourglassOutlineIcon, RemoveCircleOutlineIcon, TimeOutlineIcon } from '../../../components/icons'
import type { AskChoice, ChatMessage, Messenger } from '../../../services/messaging/messenger'
import { toast } from '../../../utils/toast'
import { SparklesIcon } from './messageIcons'
import { RichText } from './RichText'
import ConfirmDialog from './ConfirmDialog'
import { friendlyError } from './errors'
import { useNow } from './useNow'
import { askReactions, askText, askView, untilParts, type AskButton, type AskStatus } from './askModel'

/**
 * Sends an answer: the reactions first (each one toggles, worked out from the message as it is
 * now), then for "always" the thread reply. Throws what the core throws.
 */
export async function sendAskAnswer (messenger: Messenger, m: ChatMessage, me: string, choice: AskChoice): Promise<void> {
  const fresh = messenger.messagesOf(m.chat).find(x => x.id === m.id) ?? m
  for (const emoji of askReactions(fresh.reactions, me, choice)) await messenger.react(m.chat, m.id, emoji)
  if (choice === 'always') await messenger.send(m.chat, 'always', { thread: m.id })
}

const SETTLED: Partial<Record<AskStatus, { key: string; tone: 'success' | 'quiet'; Icon: typeof TimeOutlineIcon }>> = {
  approved: { key: 'msg_ask_allowed', tone: 'success', Icon: CheckmarkCircleIcon },
  approved_always: { key: 'msg_ask_allowed_always', tone: 'success', Icon: CheckmarkCircleIcon },
  denied: { key: 'msg_ask_declined', tone: 'quiet', Icon: CloseCircleIcon },
  expired: { key: 'msg_ask_expired', tone: 'quiet', Icon: TimeOutlineIcon },
  withdrawn: { key: 'msg_ask_withdrawn', tone: 'quiet', Icon: RemoveCircleOutlineIcon },
}

export function AskCardView ({ m, me, nameOf, radius, onAnswer }: {
  m: ChatMessage
  me: string
  nameOf: (key: string) => string
  radius: string
  onAnswer: (m: ChatMessage, choice: AskChoice) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const [sent, setSent] = useState<AskChoice | undefined>()
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Reads the time again every 30 s while it can still expire (once decided, rarely).
  const open = !!m.ask && !m.ask.answered
  const now = useNow(open ? 30_000 : 3_600_000)
  const view = askView(m, me, now, { sent, changing })
  const relative = useMemo(() => new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }), [i18n.language])
  const headerId = useId()
  const statusId = useId()
  const changeRef = useRef<HTMLButtonElement | null>(null)
  const buttonsRef = useRef<HTMLDivElement | null>(null)
  /** where focus goes after the buttons come or go (they'd otherwise take it with them) */
  const focusNext = useRef<'change' | 'buttons' | null>(null)
  useEffect(() => {
    const target = focusNext.current
    focusNext.current = null
    if (target === 'change') changeRef.current?.focus()
    if (target === 'buttons') buttonsRef.current?.querySelector('button')?.focus()
  })
  // Decided by the agent: whatever was pressed here no longer matters.
  useEffect(() => { if (m.ask?.answered) { setSent(undefined); setChanging(false) } }, [m.ask?.answered])

  if (!view || !m.ask) return null
  const name = nameOf(m.person)

  const run = async (choice: AskChoice) => {
    setBusy(true)
    setSent(choice)
    setChanging(false)
    focusNext.current = 'change'
    try {
      await onAnswer(m, choice)
      // A reaction shows on the message now, so the card follows it from here (taking it off
      // brings the buttons back). A thread reply doesn't, so "always" stays marked as sent.
      if (choice !== 'always') setSent(undefined)
    } catch (error) {
      setSent(undefined)
      throw error
    } finally {
      setBusy(false)
    }
  }
  const press = (button: AskButton) => {
    if (button.confirm) { setConfirming(true); return }
    void run(button.choice).catch(error => toast.error(friendlyError(error)))
  }

  const settled = SETTLED[view.status]
  const quiet = { color: 'text.secondary', fontSize: 12 }
  const statusLine = settled
    ? <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: theme => (settled.tone === 'success' ? theme.tokens.success : theme.palette.text.secondary) }}>
        <settled.Icon aria-hidden sx={{ fontSize: 14 }} />
        <Typography id={statusId} variant="caption" fontWeight={settled.tone === 'success' ? 700 : 600} sx={{ color: 'inherit' }}>{t(settled.key)}</Typography>
      </Stack>
    : view.status === 'sent'
      ? <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1} rowGap={0.25}>
          <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: 'text.secondary' }}>
            <HourglassOutlineIcon aria-hidden sx={{ fontSize: 14 }} />
            <Typography id={statusId} variant="caption" fontWeight={600} sx={{ color: 'inherit' }}>{t('msg_ask_sent', { name })}</Typography>
          </Stack>
          <ButtonBase ref={changeRef} disabled={busy} aria-describedby={statusId} onClick={() => { focusNext.current = 'buttons'; setChanging(true) }}
            sx={{ fontSize: 12, fontWeight: 700, color: theme => theme.tokens.info, borderRadius: 0.5, px: 0.25, textDecoration: 'underline', textUnderlineOffset: '2px',
              '&:hover': { textDecorationThickness: '2px' }, '&.Mui-disabled': { opacity: 0.6 }, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 1 } }}>
            {t('msg_ask_change')}
          </ButtonBase>
        </Stack>
      : <Stack direction="row" alignItems="center" gap={0.5} sx={{ color: 'text.secondary' }}>
          <TimeOutlineIcon aria-hidden sx={{ fontSize: 14 }} />
          <Typography id={statusId} variant="caption" sx={{ color: 'inherit' }}>{t('msg_ask_expires', { time: (({ value, unit }) => relative.format(value, unit))(untilParts(view.expiresAt, now)) })}</Typography>
        </Stack>

  return <Box role="group" aria-labelledby={headerId} sx={{ px: 2, py: 1.5, borderRadius: radius, minWidth: 220, maxWidth: 440, bgcolor: theme => theme.tokens.fillTertiary, border: '1px solid', borderColor: theme => theme.tokens.separator, color: 'text.primary' }}>
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ mb: 0.75, color: 'text.secondary' }}>
      <SparklesIcon aria-hidden sx={{ fontSize: 15 }} />
      <Typography id={headerId} variant="caption" fontWeight={700} sx={{ color: 'inherit' }}>{t('msg_ask_header', { name })}</Typography>
    </Stack>
    <RichText source={askText(m)} nameOf={nameOf} me={me} />
    {view.buttons.length > 0 && <>
      {view.denyOnly && <Typography variant="caption" component="p" sx={{ ...quiet, mt: 1 }}>{t('msg_ask_deny_only')}</Typography>}
      <Stack ref={buttonsRef} direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1.25 }}>
        {view.buttons.map(button => <Button key={button.choice} size="small" disabled={busy} variant={button.primary ? 'contained' : 'text'} onClick={() => press(button)}
          aria-haspopup={button.confirm ? 'dialog' : undefined}
          sx={{ borderRadius: 999, px: 2, minHeight: 36, fontWeight: 700,
            ...(!button.primary && { color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.separator } }),
            '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 2 } }}>
          {t(button.label)}
        </Button>)}
      </Stack>
    </>}
    <Box sx={{ mt: 1 }}>{statusLine}</Box>
    <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} title={t('msg_ask_always_title')} body={t('msg_ask_always_body', { name })} action={t('msg_ask_exec_always')}
      onConfirm={async () => { await run('always'); focusNext.current = 'change'; setConfirming(false) }} />
  </Box>
}
