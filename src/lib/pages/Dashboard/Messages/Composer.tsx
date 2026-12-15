/**
 * The message composer, in the chat and in a thread: a formatting toolbar (bold, italic, strike,
 * link, lists, code, quote; format.ts `applyFormat`), the text, an emoji button, an @ button and
 * Send. Enter sends, Shift+Enter adds a line; ⌘B / ⌘I / ⌘⇧X (Ctrl elsewhere) format.
 *
 * Mentions: typing @ lists the chat's people (format.ts `mentionQuery`); picking one writes
 * "@Name" (`insertMention`) and remembers who it was, and on sending each picked "@Name" becomes
 * their mention token (`encodeMentions`). The list is a listbox the text field drives
 * (aria-activedescendant), so the keyboard stays in the text: ↑ ↓ move, Enter or Tab picks,
 * Escape closes.
 *
 * `footer` sits under the text (the thread's "Also send to #channel").
 *
 * Editing: `editing` puts a message's text in the composer (its mentions as "@Name" again), with
 * "Editing message" above it. Enter saves, Esc cancels, and what you were writing comes back.
 * ↑ in an empty composer edits your last message (`onEditLast`), as in Slack.
 *
 * Commands (BRC-218, with `onCommand`): "/" lists the verbs (what works here first, the rest
 * greyed under "Not available in BSV Browser"); after the verb, the next argument is hinted, and
 * the recipient is picked from the chat's people (kept like a mention, so it resolves exactly).
 * Arrows and Tab only move in the list; Enter or Tab accepts, Esc closes it. Enter runs a command
 * (`onCommand`); "//" sends a message that starts with "/". `bound` is the message a /tip or
 * /cancel applies to, shown above the text.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputBase, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { CheckmarkIcon, CloseIcon, CodeSlashOutlineIcon, HappyOutlineIcon, LinkOutlineIcon, PaperPlaneOutlineIcon, PencilOutlineIcon } from '../../../components/icons'
import { applyFormat, encodeMentions, insertMention, mentionQuery, safeUrl, type FormatAction } from '../../../services/messaging/format'
import { readInput, type VerbInfo } from '../../../services/messaging/commands'
import { commandAssist, usageArgs } from './commandModel'
import { toast } from '../../../utils/toast'
import { EmojiPicker } from './EmojiPicker'
import { AtIcon, BoldIcon, BulletsIcon, ItalicIcon, NumbersIcon, QuoteIcon, StrikeIcon } from './messageIcons'
import { mentionCandidates, shortcutAction, withScheme } from './messagesModel'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { kindOf } from './names'
import { friendlyError } from './errors'

const MAC = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
const MOD = MAC ? '⌘' : 'Ctrl+'
const SHIFT = MAC ? '⇧' : 'Shift+'

export interface ComposerProps {
  placeholder: string
  /** what the text field is, for screen readers */
  label: string
  /** the chat's people, for @ */
  people: string[]
  me: string
  nameOf: (key: string) => string
  faceOf?: FaceOf
  /** gets the text with mention tokens; throws to keep the draft */
  onSend: (text: string) => Promise<void>
  /** a change clears the draft (another chat or thread) */
  resetKey: string
  footer?: ReactNode
  autoFocus?: boolean
  disabled?: boolean
  /** a message being edited: its id, its text for the composer, and the people its mentions name */
  editing?: { id: string; source: string; picked: Array<{ name: string; who: string }> } | null
  /** saves an edit (empty text: the parent asks to delete it instead) */
  onSaveEdit?: (id: string, text: string) => Promise<void>
  onCancelEdit?: () => void
  /** ↑ in an empty composer */
  onEditLast?: () => void
  /** runs a command (its text with mention tokens); true when done (the draft clears), false to keep it */
  onCommand?: (text: string) => Promise<boolean>
  /** the message a /tip or /cancel applies to */
  bound?: { label: string; excerpt?: string } | null
  onClearBound?: () => void
  /** text to put in the composer (a new `n` each time), such as "/tip " from a message's menu */
  prefill?: { text: string; n: number } | null
}

type Item =
  | { id: string; kind: 'verb'; verb: VerbInfo; enabled: boolean }
  | { id: string; kind: 'person'; who: string; name: string; enabled: true }

export default function Composer ({ placeholder, label, people, me, nameOf, faceOf, onSend, resetKey, footer, autoFocus, disabled, editing, onSaveEdit, onCancelEdit, onEditLast, onCommand, bound, onClearBound, prefill }: ComposerProps) {
  const { t } = useTranslation()
  const listId = useId()
  const [draft, setDraft] = useState('')
  const [caret, setCaret] = useState(0)
  const [picked, setPicked] = useState<Array<{ name: string; who: string }>>([])
  const [sending, setSending] = useState(false)
  const [active, setActive] = useState(0)
  /** the @word the list was closed for (Escape), so it stays closed until the word changes */
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [linkOpen, setLinkOpen] = useState<{ start: number; end: number; text: string } | null>(null)
  const [emojiAnchor, setEmojiAnchor] = useState<HTMLElement | null>(null)
  const input = useRef<HTMLTextAreaElement | null>(null)
  /** a selection to put back after the text changes */
  const pendingSelection = useRef<{ start: number; end: number } | null>(null)

  useEffect(() => { setDraft(''); setPicked([]); setCaret(0); setDismissed(null); stash.current = null }, [resetKey])
  // Editing: the message's text in place of the draft, and the draft back afterwards.
  const stash = useRef<{ draft: string; picked: Array<{ name: string; who: string }> } | null>(null)
  const editingId = editing?.id
  useEffect(() => {
    if (editing) {
      if (!stash.current) stash.current = { draft, picked }
      setPicked(editing.picked)
      setText(editing.source, editing.source.length)
    } else if (stash.current) {
      const kept = stash.current
      stash.current = null
      setPicked(kept.picked)
      setText(kept.draft, kept.draft.length)
    }
  }, [editingId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (prefill) setText(prefill.text, prefill.text.length) }, [prefill?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const sel = pendingSelection.current
    const el = input.current
    if (!sel || !el) return
    pendingSelection.current = null
    el.focus()
    el.setSelectionRange(sel.start, sel.end)
    setCaret(sel.end)
  }, [draft])

  // The list under the caret: verbs after "/", the command's recipient from the chat's people, else people for an @mention.
  const assist = onCommand && !editing ? commandAssist(draft, caret) : undefined
  const recipient = assist?.kind === 'args' ? assist.recipient : undefined
  const query = assist?.kind === 'verbs' || recipient ? undefined : mentionQuery(draft, caret)
  const queryKey = assist?.kind === 'verbs' ? `v:${assist.prefix}` : recipient ? `r:${recipient.from}:${recipient.query}` : query ? `${query.from}:${query.query}` : null
  const items = useMemo<Item[]>(() => {
    if (!queryKey || queryKey === dismissed) return []
    if (assist?.kind === 'verbs') return assist.verbs.map(v => ({ id: v.verb, kind: 'verb' as const, verb: v, enabled: v.status === 'run' }))
    const q = recipient ? recipient.query : query?.query
    if (q === undefined) return []
    return mentionCandidates(people, me, q, nameOf).map(c => ({ id: c.who, kind: 'person' as const, who: c.who, name: c.name, enabled: true as const }))
  }, [queryKey, dismissed, people, me, nameOf]) // eslint-disable-line react-hooks/exhaustive-deps
  const choices = items.filter(i => i.enabled)
  const listOpen = items.length > 0
  useEffect(() => { setActive(0) }, [queryKey])

  const setText = (value: string, start: number, end = start) => { pendingSelection.current = { start, end }; setDraft(value) }
  const selection = () => {
    const el = input.current
    return el ? { start: el.selectionStart ?? draft.length, end: el.selectionEnd ?? draft.length } : { start: draft.length, end: draft.length }
  }
  const format = (action: FormatAction) => {
    if (action === 'link') { const { start, end } = selection(); setLinkOpen({ start, end, text: draft.slice(start, end) }); return }
    const { start, end } = selection()
    const next = applyFormat(draft, start, end, action)
    setText(next.value, next.start, next.end)
  }
  const pickMention = (who: string, name: string) => {
    const next = insertMention(draft, caret, name)
    setPicked(list => (list.some(p => p.who === who) ? list : [...list, { name, who }]))
    setText(next.value, next.caret)
  }
  const insertText = (text: string) => {
    const { start, end } = selection()
    const next = draft.slice(0, start) + text + draft.slice(end)
    setText(next, start + text.length)
  }
  const pick = (item: Item) => {
    if (!item.enabled) return
    if (item.kind === 'verb') { setText(`/${item.verb.verb} `, item.verb.verb.length + 2); return }
    if (recipient) {
      const piece = `@${item.name} `
      setPicked(list => (list.some(p => p.who === item.who) ? list : [...list, { name: item.name, who: item.who }]))
      setText(draft.slice(0, recipient.from) + piece + draft.slice(caret), recipient.from + piece.length)
      return
    }
    pickMention(item.who, item.name)
  }
  const startMention = () => {
    const { start } = selection()
    const before = draft.slice(0, start)
    insertText(before && !/\s$/.test(before) ? ' @' : '@')
  }

  const send = async () => {
    const text = draft.trim()
    if (sending || disabled) return
    if (editing) {
      setSending(true)
      try { await onSaveEdit?.(editing.id, text ? encodeMentions(text, picked) : '') } catch (error) { toast.error(friendlyError(error, 'msg_send_failed')) } finally { setSending(false); input.current?.focus() }
      return
    }
    if (!text) return
    const read = onCommand ? readInput(text) : undefined
    if (read?.kind === 'command') {
      setSending(true)
      try {
        // A command: run here (anything that moves money is confirmed first), never sent as typed.
        if (await onCommand!(encodeMentions(text, picked))) { setDraft(''); setPicked([]); setCaret(0); onClearBound?.() }
      } catch (error) {
        toast.error(friendlyError(error, 'msg_send_failed'))
      } finally { setSending(false); input.current?.focus() }
      return
    }
    // A message shows in the chat at once, so the composer empties at once too (the next one can be
    // typed while this one goes out). If it can't be sent, its text comes back, unless something
    // new was typed meanwhile.
    // "//" at the start: a message that starts with "/".
    const message = encodeMentions(read?.kind === 'chat' && text.startsWith('//') ? read.text : text, picked)
    const kept = { draft, picked }
    setDraft(''); setPicked([]); setCaret(0)
    input.current?.focus()
    try {
      await onSend(message)
    } catch (error) {
      toast.error(friendlyError(error, 'msg_send_failed'))
      setDraft(current => current || kept.draft)
      setPicked(current => (current.length ? current : kept.picked))
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (listOpen) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDismissed(queryKey); return }
      // Arrows only move in the list; the text changes only when one is accepted (BRC-218 4.5).
      if (choices.length && event.key === 'ArrowDown') { event.preventDefault(); setActive(a => (a + 1) % choices.length); return }
      if (choices.length && event.key === 'ArrowUp') { event.preventDefault(); setActive(a => (a - 1 + choices.length) % choices.length); return }
      if (choices.length && (event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
        const c = choices[active] ?? choices[0]
        // A whole verb that needs nothing more ("/help", "/standing") runs on Enter.
        const whole = assist?.kind === 'verbs' && c.kind === 'verb' && assist.prefix.toLowerCase() === c.verb.verb && !usageArgs(c.verb).some(a => a.startsWith('<'))
        if (!(whole && event.key === 'Enter')) { event.preventDefault(); pick(c); return }
      }
    }
    const action = shortcutAction(event, MAC)
    if (action) { event.preventDefault(); format(action); return }
    if (event.key === 'Escape' && editing) { event.preventDefault(); event.stopPropagation(); onCancelEdit?.(); return }
    if (event.key === 'ArrowUp' && !editing && !draft && onEditLast && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) { event.preventDefault(); onEditLast(); return }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send() }
  }

  const tools: Array<{ action: FormatAction; label: string; icon: ReactNode; keys?: string } | 'gap'> = [
    { action: 'bold', label: t('msg_fmt_bold'), icon: <BoldIcon />, keys: `${MOD}B` },
    { action: 'italic', label: t('msg_fmt_italic'), icon: <ItalicIcon />, keys: `${MOD}I` },
    { action: 'strike', label: t('msg_fmt_strike'), icon: <StrikeIcon />, keys: `${MOD}${SHIFT}X` },
    'gap',
    { action: 'link', label: t('msg_fmt_link'), icon: <LinkOutlineIcon /> },
    'gap',
    { action: 'bullets', label: t('msg_fmt_bullets'), icon: <BulletsIcon /> },
    { action: 'numbers', label: t('msg_fmt_numbers'), icon: <NumbersIcon /> },
    'gap',
    { action: 'code', label: t('msg_fmt_code'), icon: <CodeSlashOutlineIcon /> },
    { action: 'quote', label: t('msg_fmt_quote'), icon: <QuoteIcon /> },
  ]
  const small = { width: 30, height: 30, borderRadius: 2, color: 'text.secondary', '& svg': { fontSize: 17 }, '&:hover': { color: 'text.primary' } }
  const activeItem = choices[active] ?? choices[0]
  const activeId = listOpen && activeItem ? `${listId}-${activeItem.id}` : undefined
  const next = assist?.kind === 'args' ? assist.next : undefined
  const option = (item: Item, children: ReactNode) => <Box component="li" key={item.id} id={`${listId}-${item.id}`} role="option" aria-selected={item === activeItem} aria-disabled={!item.enabled || undefined}
    onMouseDown={event => { event.preventDefault(); pick(item) }} onMouseEnter={() => { const i = choices.indexOf(item); if (i >= 0) setActive(i) }}
    sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.25, px: 1, py: 0.75, borderRadius: 2, cursor: item.enabled ? 'pointer' : 'default', opacity: item.enabled ? 1 : 0.5, bgcolor: theme => (item === activeItem ? theme.tokens.fillSecondary : 'transparent') }}>
    {children}
  </Box>
  const heading = (text: string) => <Typography variant="caption" color="text.secondary" fontWeight={700} component="li" role="presentation" sx={{ listStyle: 'none', px: 1, pt: 1, pb: 0.5, textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 11 }}>{text}</Typography>
  const verbRow = (item: Extract<Item, { kind: 'verb' }>) => option(item, <Box sx={{ minWidth: 0 }}>
    <Stack direction="row" alignItems="baseline" gap={1}>
      <Typography variant="body2" fontWeight={700}>/{item.verb.verb}</Typography>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 }}>{item.verb.usage.split(' ').slice(1).join(' ')}</Typography>
    </Stack>
    {item.enabled && <Typography variant="caption" color="text.secondary" component="p" noWrap>{t(`msg_cmd_sum_${item.verb.verb}` as 'msg_cmd_sum_pay')}</Typography>}
  </Box>)

  return <Box sx={{ position: 'relative' }}>
    {/* The @ list: above the composer, over the messages. */}
    {listOpen && <Paper elevation={8} sx={{ position: 'absolute', bottom: '100%', left: 0, right: 0, mb: 1, borderRadius: 3, overflow: 'hidden', zIndex: 2, maxWidth: assist?.kind === 'verbs' ? 440 : 360, maxHeight: 360, overflowY: 'auto' }}>
      <Box component="ul" role="listbox" id={listId} aria-label={assist?.kind === 'verbs' ? t('msg_cmd_list') : t('msg_mention_people')} sx={{ m: 0, p: 0.5 }}>
        {assist?.kind === 'verbs'
          ? <>
              {items.some(i => i.enabled) && heading(t('msg_cmd_works_here'))}
              {items.filter((i): i is Extract<Item, { kind: 'verb' }> => i.kind === 'verb' && i.enabled).map(verbRow)}
              {items.some(i => !i.enabled) && heading(t('msg_cmd_not_here'))}
              {items.filter((i): i is Extract<Item, { kind: 'verb' }> => i.kind === 'verb' && !i.enabled).map(verbRow)}
            </>
          : <>
              {heading(t('msg_mention_people'))}
              {items.map(item => item.kind === 'person' && option(item, <>
                <PersonAvatar person={item.who} me={me} size={24} faceOf={faceOf} />
                <Typography variant="body2" fontWeight={600} noWrap sx={kindOf(nameOf, item.who) === 'generated' ? { color: 'text.secondary' } : undefined}>{item.name}</Typography>
              </>))}
            </>}
      </Box>
    </Paper>}
    {bound && <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 0.75, pl: 1.25, borderLeft: '3px solid', borderColor: 'text.primary' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" fontWeight={700} component="p">{bound.label}</Typography>
        {bound.excerpt && <Typography variant="caption" color="text.secondary" component="p" noWrap>{bound.excerpt}</Typography>}
      </Box>
      <Tooltip title={t('msg_cmd_unbind')}><IconButton size="small" onClick={onClearBound} aria-label={t('msg_cmd_unbind')}><CloseIcon fontSize="small" /></IconButton></Tooltip>
    </Stack>}

    {editing && <Stack direction="row" alignItems="center" gap={1} role="status" sx={{ mb: 0.75, pl: 1.25 }}>
      <PencilOutlineIcon aria-hidden sx={{ fontSize: 15, color: 'text.secondary' }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" fontWeight={700} component="p">{t('msg_editing')}</Typography>
        <Typography variant="caption" color="text.secondary" component="p" noWrap>{t('msg_edit_hint')}</Typography>
      </Box>
      <Tooltip title={t('msg_cancel_edit')}><IconButton size="small" onClick={onCancelEdit} aria-label={t('msg_cancel_edit')}><CloseIcon fontSize="small" /></IconButton></Tooltip>
    </Stack>}
    <Box sx={{ borderRadius: '20px', bgcolor: theme => theme.tokens.fillTertiary, border: '1px solid', borderColor: theme => (editing ? theme.tokens.info : 'transparent'), transition: 'border-color 120ms', '&:focus-within': { borderColor: theme => (editing ? theme.tokens.info : theme.tokens.separator) }, opacity: disabled ? 0.6 : 1 }}>
      <Stack direction="row" alignItems="center" role="toolbar" aria-label={t('msg_fmt_toolbar')} sx={{ px: 1, pt: 0.5, gap: 0.25 }}>
        {tools.map((tool, index) => tool === 'gap'
          ? <Box key={`gap-${index}`} aria-hidden sx={{ width: '1px', height: 16, mx: 0.5, bgcolor: theme => theme.tokens.separator }} />
          : <Tooltip key={tool.action} title={tool.keys ? `${tool.label} (${tool.keys})` : tool.label} disableInteractive>
              <span><IconButton size="small" disabled={disabled} aria-label={tool.label} aria-keyshortcuts={tool.keys ? tool.keys.replace('⌘', 'Meta+').replace('⇧', 'Shift+') : undefined}
                onMouseDown={event => event.preventDefault()} onClick={() => format(tool.action)} sx={small}>{tool.icon}</IconButton></span>
            </Tooltip>)}
      </Stack>
      <InputBase inputRef={input} value={draft} multiline maxRows={10} fullWidth autoFocus={autoFocus} disabled={disabled} placeholder={placeholder}
        onChange={event => { setDraft(event.target.value); setCaret(event.target.selectionStart ?? event.target.value.length) }}
        onSelect={event => setCaret((event.target as HTMLTextAreaElement).selectionStart ?? 0)}
        onKeyDown={onKeyDown}
        inputProps={{ 'aria-label': label, maxLength: 4000, role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': listOpen, 'aria-controls': listOpen ? listId : undefined, 'aria-activedescendant': activeId }}
        sx={{ px: 2, py: 1, typography: 'body2' }} />
      {assist?.kind === 'args' && <Stack direction="row" alignItems="center" gap={0.5} flexWrap="wrap" sx={{ px: 2, pb: 0.5 }}>
        <Typography variant="caption" fontWeight={700} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 }}>/{assist.verb.verb}</Typography>
        {usageArgs(assist.verb).map(arg => <Box key={arg} component="span" sx={{ px: 0.75, borderRadius: 999, fontSize: 11, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '18px',
          color: arg === next ? 'background.default' : 'text.secondary', bgcolor: theme => (arg === next ? theme.palette.text.primary : theme.tokens.fillSecondary) }}>{arg}</Box>)}
        <Box component="span" role="status" aria-live="polite" sx={visuallyHidden}>{next ? t('msg_cmd_next', { arg: next }) : ''}</Box>
      </Stack>}
      {footer && <Box sx={{ px: 1.5 }}>{footer}</Box>}
      <Stack direction="row" alignItems="center" gap={0.25} sx={{ px: 1, pb: 0.75 }}>
        <Tooltip title={t('msg_emoji_insert')} disableInteractive><span>
          <IconButton size="small" disabled={disabled} aria-label={t('msg_emoji_insert')} aria-haspopup="dialog" onClick={event => setEmojiAnchor(event.currentTarget)} sx={small}><HappyOutlineIcon /></IconButton>
        </span></Tooltip>
        <Tooltip title={t('msg_mention_someone')} disableInteractive><span>
          <IconButton size="small" disabled={disabled} aria-label={t('msg_mention_someone')} onMouseDown={event => event.preventDefault()} onClick={startMention} sx={small}><AtIcon /></IconButton>
        </span></Tooltip>
        <Box sx={{ flex: 1 }} />
        <Tooltip title={editing ? t('msg_link_save') : t('msg_send')} disableInteractive><span>
          <IconButton onClick={() => void send()} disabled={(!editing && !draft.trim()) || sending || disabled} aria-label={editing ? t('msg_link_save') : t('msg_send')}
            sx={{ width: 34, height: 34, bgcolor: 'text.primary', color: 'background.default', '&:hover': { bgcolor: 'text.primary', opacity: 0.85 }, '&.Mui-disabled': { bgcolor: theme => theme.tokens.fillSecondary, color: theme => theme.tokens.textDisabled } }}>
            {editing ? <CheckmarkIcon sx={{ fontSize: 17 }} /> : <PaperPlaneOutlineIcon sx={{ fontSize: 16 }} />}
          </IconButton>
        </span></Tooltip>
      </Stack>
    </Box>

    <EmojiPicker open={!!emojiAnchor} anchorEl={emojiAnchor} onClose={() => setEmojiAnchor(null)} onPick={insertText} label={t('msg_emoji_insert')} />
    <LinkDialog open={linkOpen} onClose={() => { setLinkOpen(null); input.current?.focus() }} onSave={(text, href) => {
      if (!linkOpen) return
      const { start, end } = linkOpen
      const replaced = draft.slice(0, start) + text + draft.slice(end)
      const next = applyFormat(replaced, start, start + text.length, 'link', href)
      setLinkOpen(null)
      setText(next.value, next.start, next.end)
    }} />
  </Box>
}

function LinkDialog ({ open, onClose, onSave }: { open: { text: string } | null; onClose: () => void; onSave: (text: string, href: string) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [link, setLink] = useState('')
  useEffect(() => { if (open) { setText(open.text); setLink('') } }, [open])
  const href = link.trim() ? withScheme(link) : ''
  const valid = !!href && !!safeUrl(href)
  const save = () => { if (valid) onSave(text.trim() || href, href) }
  return <Dialog open={!!open} onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="msg-link-title">
    <DialogTitle id="msg-link-title">{t('msg_link_title')}</DialogTitle>
    <DialogContent>
      <Stack gap={2} sx={{ pt: 1 }}>
        <TextField size="small" fullWidth label={t('msg_link_text')} value={text} onChange={event => setText(event.target.value)} autoFocus={!open?.text} inputProps={{ maxLength: 500 }} />
        <TextField size="small" fullWidth label={t('msg_link_url')} value={link} onChange={event => setLink(event.target.value)} autoFocus={!!open?.text} placeholder="https://"
          error={!!link.trim() && !valid} helperText={link.trim() && !valid ? t('msg_link_invalid') : ' '}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } }} inputProps={{ inputMode: 'url', spellCheck: false }} />
      </Stack>
    </DialogContent>
    <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
      <Button onClick={onClose} sx={{ borderRadius: '14px', minHeight: 40, bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('copy_cancel')}</Button>
      <Button variant="contained" disabled={!valid} onClick={save} sx={{ borderRadius: '14px', minHeight: 40 }}>{t('msg_link_save')}</Button>
    </DialogActions>
  </Dialog>
}
