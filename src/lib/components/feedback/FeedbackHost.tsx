import { useTranslation } from 'react-i18next'
import { useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { Box, Button, IconButton, Paper, Stack, TextField, Typography } from '@mui/material'
import { useLocation } from 'react-router-dom'
import { UserContext } from '../../UserContext'
import BottomSheet from '../BottomSheet'
import { CloseIcon, OpenOutlineIcon, ChatbubbleOutlineIcon } from '../icons'
import { invitation, canInvite, OPEN_FEEDBACK } from './invitation'
import { reactions } from './feedback'
import { useFeedback } from './useFeedback'
import { faces, feedbackWords } from './words'

const platform = () =>
  /Mac/i.test(navigator.platform) ? 'macOS' : /Win/i.test(navigator.platform) ? 'Windows' : 'Linux'

async function openIssue(url: string) {
  if (!navigator.onLine) throw new Error()
  if (window.electronAPI?.openFeedbackDraft) {
    if (!await window.electronAPI.openFeedbackDraft(url)) throw new Error()
    return
  }
  // Development in a standalone browser.
  window.open(url, '_blank', 'noopener,noreferrer')
}

function calm() {
  return (
    document.hasFocus() &&
    !document.hidden &&
    navigator.onLine &&
    !document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [data-testid="star-prompt"], input:focus,textarea:focus,[contenteditable="true"]:focus'
    )
  )
}

export default function FeedbackHost({ blocked }: { blocked: boolean }) {
  const { pathname, search } = useLocation()
  const w = feedbackWords(useTranslation().i18n?.language)
  const { appVersion } = useContext(UserContext)
  const pending = useSyncExternalStore(invitation.subscribe, invitation.snapshot)
  const params = new URLSearchParams(search)
  const home =
    pathname === '/dashboard' ||
    (pathname === '/dashboard/payments' && params.get('step') === 'who' && params.get('tab') === 'send')
  const [idle, setIdle] = useState(false)
  const allowed = !!pending && canInvite(pending.at)
  const { form, open, close, edit, draft, submit, back, failed, opening, write } = useFeedback(
    invitation,
    'bsv-desktop',
    appVersion,
    platform(),
    idle && !blocked && home && (!pending || allowed),
    openIssue
  )
  useEffect(() => {
    const manual = () => open('settings')
    window.addEventListener(OPEN_FEEDBACK, manual)
    return () => window.removeEventListener(OPEN_FEEDBACK, manual)
  }, [open])
  const asking = form?.step === 'ask'
  useEffect(() => {
    if (!home || blocked) {
      setIdle(false)
      return
    }
    if (!allowed && !asking) return
    const check = () => setIdle(calm())
    check()
    // Only monitor the brief invitation window, never poll in normal use.
    const observer = new MutationObserver(check)
    observer.observe(document.body, { childList: true, subtree: true })
    const events = ['focus', 'blur', 'focusin', 'focusout', 'online', 'offline', 'visibilitychange']
    for (const name of events) window.addEventListener(name, check, true)
    return () => {
      observer.disconnect()
      for (const name of events) window.removeEventListener(name, check, true)
    }
  }, [home, blocked, allowed, asking])
  useEffect(() => {
    if (!asking) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [asking, close])

  if (!form || blocked) return null
  if (asking)
    return (
      <Paper
        elevation={0}
        role="region"
        aria-label={w.title}
        sx={{
          position: 'fixed',
          right: 24,
          bottom: 'calc(24px + var(--announcement-height, 0px))',
          width: 'min(380px, calc(100vw - 48px))',
          p: 2.5,
          borderRadius: '22px',
          zIndex: theme => theme.zIndex.appBar + 1,
          boxShadow: theme => '0 0 0 1px ' + theme.tokens.hairline + ', 0 14px 40px -10px rgba(0,0,0,.24)'
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography sx={{ flex: 1, fontWeight: 600 }} aria-live="polite">
            {form.source === 'request' ? w.request : w.payment}
          </Typography>
          <IconButton aria-label={w.close} onClick={close} size="small">
            <CloseIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Stack>
        <Stack direction="row" spacing={1} mt={1.75}>
          {reactions.map(r => (
            <Button
              key={r}
              onClick={() => write(r)}
              sx={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'column',
                gap: 0.75,
                py: 1.75,
                bgcolor: theme => theme.tokens.fillSecondary,
                color: 'text.primary',
                fontSize: 13,
                lineHeight: 1.3,
                borderRadius: '16px',
                '&:focus-visible': { outline: '2px solid currentColor', outlineOffset: 2 }
              }}
            >
              <Box component="span" aria-hidden="true" sx={{ fontSize: 29, lineHeight: 1.2 }}>
                {faces[r]}
              </Box>
              {w[r]}
            </Button>
          ))}
        </Stack>
      </Paper>
    )
  const opened = form.step === 'opened'
  const error = failed ? w.failed : draft?.error ? w[draft.error] : ''
  return (
    <BottomSheet
      open
      onClose={close}
      width="xs"
      title={w.title}
      icon={<ChatbubbleOutlineIcon />}
      onBack={opened || form.reaction ? back : undefined}
      actions={
        opened ? (
          <Button variant="contained" fullWidth onClick={close}>
            {w.done}
          </Button>
        ) : (
          <Stack spacing={0.5} sx={{ width: '100%' }}>
            <Button
              variant="contained"
              fullWidth
              disabled={!draft?.url || opening}
              endIcon={<OpenOutlineIcon />}
              onClick={() => void submit()}
            >
              {w.review}
            </Button>
            <Button onClick={close}>{w.skip}</Button>
          </Stack>
        )
      }
    >
      <Stack spacing={2} sx={{ pb: 2 }}>
        <Typography component="h3" variant="h5" sx={{ fontWeight: 650, textWrap: 'balance' }}>
          {opened ? w.opened : form.reaction ? (form.reaction === 'bad' ? w.improve : w.positive) : w.general}
        </Typography>
        {opened ? (
          <Typography>{w.finish}</Typography>
        ) : (
          <>
            <TextField
              disabled={opening}
              autoFocus
              multiline
              minRows={4}
              maxRows={8}
              fullWidth
              value={form.text}
              inputProps={{ maxLength: 1500, 'aria-label': w.general }}
              placeholder={w.placeholder}
              onChange={event => edit(event.target.value)}
              error={!!error}
              helperText={error || undefined}
            />
            <Typography color="text.secondary" variant="body2">
              {w.privacy}
            </Typography>
            <Typography color="text.secondary" variant="caption">
              BSV Browser {appVersion} · {platform()} · GitHub
            </Typography>
          </>
        )}
      </Stack>
    </BottomSheet>
  )
}
