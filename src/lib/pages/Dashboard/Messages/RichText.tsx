/**
 * A message's formatted text (format.ts `parse`): paragraphs, quotes, code, lists, and inline
 * bold, italic, strike, code, links and mentions. Drawn in the bubble's own ink (currentColor), so
 * the same marks read on your dark bubbles and on others' light ones.
 *
 * Links are http(s) only (format.ts drops anything else). Choosing one asks first, showing where
 * it goes (its host, then the whole address), as the phone app does: a link's text can say
 * anything. Then it opens in the system browser, the way the app opens every outside link
 * (window.open, handled by the main process). A mention reads "@Name" on a tint; a mention of you
 * is stronger.
 */
import { Fragment, memo, useCallback, useMemo, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { parse, type Block, type Inline } from '../../../services/messaging/format'
import { useMessagesSelector } from '../../../services/messaging/messagingStore'
import { openUrl } from '../../../utils/openUrl'
import { linkHost } from './messagesModel'
import { kindOf } from './names'

// ── Asking before a link opens ───────────────────────────────────────────────

/** The link waiting for an answer ('' for none): one dialog for every message (LinkConfirmHost). */
let asked = ''
const askedListeners = new Set<() => void>()
const setAsked = (href: string) => { asked = href; askedListeners.forEach(l => l()) }
const subscribeAsked = (l: () => void) => { askedListeners.add(l); return () => { askedListeners.delete(l) } }

/** A link chosen in a message (a click, Enter, a middle click): ask first, never open straight away. */
const onLink = (event: MouseEvent<HTMLAnchorElement>) => {
  event.preventDefault()
  const href = event.currentTarget.href
  if (linkHost(href)) setAsked(href)
}

/** "Open this link?", with its host and whole address. Mounted once by the Messages screen. */
export function LinkConfirmHost () {
  const { t } = useTranslation()
  const href = useSyncExternalStore(subscribeAsked, () => asked, () => asked)
  const host = linkHost(href)
  const close = () => setAsked('')
  return <Dialog open={!!host} onClose={close} maxWidth="xs" fullWidth aria-labelledby="msg-link-open-title" aria-describedby="msg-link-open-body">
    <DialogTitle id="msg-link-open-title">{t('msg_open_link_title')}</DialogTitle>
    <DialogContent>
      <Typography variant="h6" component="p" dir="ltr" sx={{ fontWeight: 700, overflowWrap: 'anywhere', unicodeBidi: 'isolate' }}>{host}</Typography>
      <Typography variant="caption" color="text.secondary" component="p" dir="ltr" sx={{ fontFamily: MONO, overflowWrap: 'anywhere', unicodeBidi: 'isolate', mb: 1.5 }}>{href}</Typography>
      <DialogContentText id="msg-link-open-body">{t('msg_open_link_body', { host })}</DialogContentText>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
      <Button autoFocus onClick={close} sx={{ borderRadius: '14px', minHeight: 40, bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button variant="contained" onClick={() => { const url = href; close(); void openUrl(url) }} sx={{ borderRadius: '14px', minHeight: 40 }}>{t('msg_open_link_action')}</Button>
    </DialogActions>
  </Dialog>
}

const tint = (pct: number) => `color-mix(in srgb, currentColor ${pct}%, transparent)`
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function inlines (pieces: Inline[], nameOf: (key: string) => string, me: string, key = '', quiet?: (who: string) => boolean): ReactNode[] {
  return pieces.map((p, i) => {
    const k = `${key}${i}`
    switch (p.t) {
      case 'text': return <Fragment key={k}>{p.v}</Fragment>
      case 'bold': return <strong key={k}>{inlines(p.c, nameOf, me, `${k}.`, quiet)}</strong>
      case 'italic': return <em key={k}>{inlines(p.c, nameOf, me, `${k}.`, quiet)}</em>
      case 'strike': return <s key={k}>{inlines(p.c, nameOf, me, `${k}.`, quiet)}</s>
      case 'code': return <Box key={k} component="code" sx={{ fontFamily: MONO, fontSize: '0.875em', px: 0.5, py: 0.125, borderRadius: 1, bgcolor: tint(12) }}>{p.v}</Box>
      case 'link': return <Box key={k} component="a" href={p.href} target="_blank" rel="noopener noreferrer" title={p.href} onClick={onLink} onAuxClick={onLink}
        sx={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '2px', textDecorationColor: tint(55), '&:hover': { textDecorationColor: 'currentColor' }, '&:focus-visible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 1, borderRadius: 0.5 } }}>
        {inlines(p.c, nameOf, me, `${k}.`, quiet)}
      </Box>
      case 'mention': {
        const mine = !!me && p.who === me
        // A generated name (nobody named them) in the secondary text colour, as everywhere else.
        return <Box key={k} component="span" data-mention={p.who} sx={{ fontWeight: 700, px: 0.375, borderRadius: 0.75, bgcolor: tint(mine ? 26 : 12), ...(mine && { boxShadow: `inset 0 -2px 0 ${tint(60)}` }), ...(!mine && quiet?.(p.who) && { color: 'text.secondary' }) }}>@{nameOf(p.who)}</Box>
      }
    }
  })
}

function blocks (list: Block[], nameOf: (key: string) => string, me: string, key = '', quiet?: (who: string) => boolean): ReactNode[] {
  return list.map((b, i) => {
    const k = `${key}${i}`
    const gap = { mt: i === 0 ? 0 : 0.75 }
    switch (b.t) {
      case 'p': return <Box key={k} component="p" sx={{ m: 0, ...gap }}>{inlines(b.c, nameOf, me, '', quiet)}</Box>
      case 'code': return <Box key={k} component="pre" sx={{ m: 0, ...gap, p: 1, borderRadius: 1.5, bgcolor: tint(10), fontFamily: MONO, fontSize: '0.8125rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><code>{b.v}</code></Box>
      case 'quote': return <Box key={k} component="blockquote" sx={{ m: 0, ...gap, pl: 1.25, borderInlineStart: `3px solid ${tint(40)}` }}>{blocks(b.c, nameOf, me, `${k}.`, quiet)}</Box>
      case 'list': return <Box key={k} component={b.ordered ? 'ol' : 'ul'} start={b.ordered && b.start !== 1 ? b.start : undefined} sx={{ m: 0, ...gap, pl: 2.75 }}>
        {b.items.map((item, n) => <li key={n}>{inlines(item, nameOf, me, `${k}.${n}.`, quiet)}</li>)}
      </Box>
    }
  })
}

/** Formatted message text. `source` is `message.markdown`; plain bodies don't need this. */
export const RichText = memo(function RichText ({ source, nameOf, me, inverted = false }: { source: string; nameOf: (key: string) => string; me: string; /** in your own bubble (colours swapped): mentions keep the bubble's colour */ inverted?: boolean }) {
  const { t } = useTranslation()
  const parsed = useMemo(() => parse(source), [source])
  // A mention of you reads as your name in Messages, else "You" (never your identifier).
  const myName = useMessagesSelector((_s, m) => m?.displayName ?? '')
  const you = myName || t('msg_you')
  const names = useCallback((who: string) => (who === me ? you : nameOf(who)), [me, you, nameOf])
  const quiet = useCallback((who: string) => !inverted && who !== me && kindOf(nameOf, who) === 'generated', [inverted, me, nameOf])
  return <Box sx={{ typography: 'body2', color: 'inherit', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', '& strong': { fontWeight: 700 } }}>{blocks(parsed, names, me, '', quiet)}</Box>
})
