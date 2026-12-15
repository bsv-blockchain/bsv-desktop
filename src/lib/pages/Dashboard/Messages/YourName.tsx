/**
 * Your name in Messages: the name this profile shows people in its chats (`setDisplayName`, up
 * to 40 characters). Nobody checks it, and the hint says so. It's set from the page's ⋯ menu or
 * Workspace settings; the first time you start or join a workspace without one, you're asked
 * once ("Add your name", skippable).
 *
 * Other people's chosen names show where no better name is known (names.ts); in sheets about a
 * person, `ChosenNameHint` adds a quiet "Name they chose".
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import type { Messenger } from '../../../services/messaging/messenger'
import { toast } from '../../../utils/toast'
import { useNameKind } from './names'
import { friendlyError } from './errors'

const MAX = 40

/** "Name they chose", under a name that came from the person themselves. */
export function ChosenNameHint ({ person }: { person: string }) {
  const { t } = useTranslation()
  const kind = useNameKind()
  if (kind(person) !== 'chosen') return null
  return <Typography variant="caption" color="text.secondary" component="span" sx={{ display: 'block', fontStyle: 'italic' }}>{t('msg_name_chosen')}</Typography>
}

function useYourName (messenger: Messenger, open: boolean, onSaved?: () => void) {
  const { t } = useTranslation()
  const [name, setName] = useState(messenger.displayName ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setName(messenger.displayName ?? '') }, [open, messenger])
  const changed = name.trim() !== (messenger.displayName ?? '')
  const save = async () => {
    if (busy) return
    setBusy(true)
    try { await messenger.setDisplayName(name.trim()); toast.success(t('msg_your_name_saved')); onSaved?.() } catch (error) { toast.error(friendlyError(error)) } finally { setBusy(false) }
  }
  return { name, setName, busy, changed, save }
}

function NameField ({ name, setName, onEnter, autoFocus }: { name: string; setName: (s: string) => void; onEnter: () => void; autoFocus?: boolean }) {
  const { t } = useTranslation()
  return <TextField fullWidth size="small" autoFocus={autoFocus} label={t('msg_your_name')} value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: MAX }}
    helperText={t('msg_your_name_hint')} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onEnter() } }} />
}

/** Your name in Messages, from the page's ⋯ menu. */
export function YourNameSheet ({ open, onClose, messenger }: { open: boolean; onClose: () => void; messenger: Messenger }) {
  const { t } = useTranslation()
  const { name, setName, busy, changed, save } = useYourName(messenger, open, onClose)
  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('msg_your_name')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={busy || !changed} onClick={() => void save()}>{t('msg_link_save')}</Button>}>
    <NameField name={name} setName={setName} onEnter={() => { if (changed) void save() }} autoFocus />
  </BottomSheet>
}

// ── Asked once ───────────────────────────────────────────────────────────────

let asking = false
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
const read = () => asking

/** After starting or joining a workspace: ask for a name, once per profile on this computer, when there isn't one. */
export function askForNameOnce (messenger: Messenger | null | undefined) {
  if (!messenger || messenger.displayName) return
  const me = messenger.getSnapshot().me?.w ?? 'default'
  const key = `messages-name-asked-v1:${me}`
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1') } catch { return }
  asking = true
  listeners.forEach(l => l())
}

/** The prompt itself, mounted once on the Messages page. */
export function NamePrompt ({ messenger }: { messenger: Messenger }) {
  const { t } = useTranslation()
  const open = useSyncExternalStore(subscribe, read, read)
  const close = () => { asking = false; listeners.forEach(l => l()) }
  const { name, setName, busy, save } = useYourName(messenger, open, close)
  return <BottomSheet open={open} onClose={close} busy={busy} title={t('msg_name_prompt_title')} description={t('msg_name_prompt_body')} width="xs"
    actions={<Stack direction="row" gap={1} sx={{ width: '100%' }}>
      <Button size="large" fullWidth disabled={busy} onClick={close} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('msg_not_now')}</Button>
      <Button variant="contained" size="large" fullWidth disabled={busy || !name.trim()} onClick={() => void save()}>{t('msg_link_save')}</Button>
    </Stack>}>
    <NameField name={name} setName={setName} onEnter={() => { if (name.trim()) void save() }} autoFocus />
  </BottomSheet>
}
