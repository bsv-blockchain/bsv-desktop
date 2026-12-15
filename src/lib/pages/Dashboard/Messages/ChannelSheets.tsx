/**
 * Channels' sheets: Create a channel (its name shown as it will be, "#product-updates"; a private
 * one then offers the workspace's people to add right away), Browse channels (the workspace's
 * directory of open channels, Join or Open), and Channel details (name and topic, which admins
 * can change; whether new members join it by themselves; members; mute; leaving).
 */
import { useEffect, useMemo, useState } from 'react'
import { Box, Button, Checkbox, InputAdornment, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { AppsArt } from '../../../components/art/AppsArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { AddIcon, LockClosedOutlineIcon, LogOutOutlineIcon, PeopleOutlineIcon, SearchIcon } from '../../../components/icons'
import { channelName } from '../../../services/messaging/spaces'
import type { ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { toast } from '../../../utils/toast'
import { HashIcon } from './messageIcons'
import { MembersList, SettingRow, useDraft } from './WorkspaceSheets'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { usePersonNames } from './names'
import { PersonLabel } from './PersonName'
import { friendlyError } from './errors'

const fail = (error: unknown) => toast.error(friendlyError(error))
const pill = { '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: (theme: any) => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }

// ── Create a channel ─────────────────────────────────────────────────────────

export function CreateChannelSheet ({ open, onClose, messenger, ws, people = [], onCreated }: {
  open: boolean; onClose: () => void; messenger: Messenger; ws: string
  /** the workspace's other members, offered after making a private channel */
  people?: string[]
  onCreated: (chat: string) => void
}) {
  const { t } = useTranslation()
  const nameOf = usePersonNames()
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [secret, setSecret] = useState(false)
  const [busy, setBusy] = useState(false)
  /** a private channel just made: step two, adding people to it */
  const [made, setMade] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => { if (open) { setName(''); setTopic(''); setSecret(false); setMade(''); setPicked([]) } }, [open])
  const clean = channelName(name)
  const create = async () => {
    if (!clean || busy) return
    setBusy(true)
    try {
      const chat = await messenger.createChannel(ws, clean, { topic: topic.trim() || undefined, private: secret })
      if (secret && people.length) setMade(chat); else onCreated(chat)
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  const add = async () => {
    setBusy(true)
    try { if (picked.length) await messenger.addPeople(made, picked); onCreated(made) } catch (error) { fail(error) } finally { setBusy(false) }
  }

  if (made) {
    return <BottomSheet open={open} onClose={() => onCreated(made)} busy={busy} title={t('msg_ch_add_people_title', { name: clean })} description={t('msg_ch_add_people_body')} width="xs"
      actions={<Stack direction="row" gap={1} sx={{ width: '100%' }}>
        <Button size="large" fullWidth disabled={busy} onClick={() => onCreated(made)} sx={{ borderRadius: '14px', bgcolor: theme => theme.tokens.fillSecondary, color: 'text.primary' }}>{t('msg_skip')}</Button>
        <Button variant="contained" size="large" fullWidth disabled={busy || !picked.length} onClick={() => void add()}>{t('msg_add')}</Button>
      </Stack>}>
      <Box component="ul" sx={{ m: 0, p: 0 }}>
        {people.map(person => <Box component="li" key={person} sx={{ listStyle: 'none' }}>
          <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.75, borderRadius: 2, cursor: 'pointer', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
            <PersonAvatar person={person} size={32} />
            <PersonLabel person={person} nameOf={nameOf} variant="body2" fontWeight={600} sx={{ flex: 1 }} />
            <Checkbox checked={picked.includes(person)} onChange={() => setPicked(list => (list.includes(person) ? list.filter(p => p !== person) : [...list, person]))} inputProps={{ 'aria-label': nameOf(person) }} />
          </Box>
        </Box>)}
      </Box>
    </BottomSheet>
  }

  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('msg_ch_create')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={!clean || busy} onClick={() => void create()}>{t('msg_ch_create_action')}</Button>}>
    <TextField fullWidth autoFocus label={t('msg_ch_name')} value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: 80, spellCheck: false }}
      InputProps={{ startAdornment: <InputAdornment position="start">{secret ? <LockClosedOutlineIcon fontSize="small" /> : <HashIcon fontSize="small" />}</InputAdornment> }}
      helperText={<Box component="span" aria-live="polite">{clean ? `#${clean}` : ' '}</Box>}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void create() } }} sx={{ mb: 1 }} />
    <TextField fullWidth label={t('msg_ch_topic_optional')} value={topic} onChange={event => setTopic(event.target.value)} inputProps={{ maxLength: 250 }} sx={{ mb: 1.5 }} />
    <SettingRow id="msg-ch-private" title={t('msg_ch_private')} hint={t('msg_ch_private_hint')}>
      <Switch checked={secret} onChange={event => setSecret(event.target.checked)} inputProps={{ 'aria-labelledby': 'msg-ch-private-title', 'aria-describedby': 'msg-ch-private-hint' }} />
    </SettingRow>
  </BottomSheet>
}

// ── Browse channels ──────────────────────────────────────────────────────────

export function BrowseChannelsSheet ({ open, onClose, messenger, ws, workspace, onOpen, onCreate }: { open: boolean; onClose: () => void; messenger: Messenger; ws: string; workspace: string; onOpen: (chat: string) => void; onCreate: () => void }) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => { if (open) setSearch('') }, [open])
  // The directory follows the workspace (a new channel listed, one joined) while the sheet is open.
  const directory = useMemo(() => (open ? messenger.channelDirectory(ws).filter(e => !e.archived) : []), [open, ws, messenger, messenger.getSnapshot().rev]) // eslint-disable-line react-hooks/exhaustive-deps
  const q = search.trim().toLowerCase().replace(/^#/, '')
  const shown = directory.filter(e => !q || e.name.includes(q) || (e.topic ?? '').toLowerCase().includes(q))
  const join = async (chat: string) => {
    setBusy(chat)
    try { await messenger.joinChannel(chat); onOpen(chat) } catch (error) { fail(error) } finally { setBusy('') }
  }
  return <BottomSheet open={open} onClose={onClose} title={t('msg_ch_browse')} description={workspace} width="sm">
    {directory.length > 0 && <TextField size="small" fullWidth autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder={t('msg_ch_search')} inputProps={{ 'aria-label': t('msg_ch_search') }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ mb: 1.5, ...pill }} />}
    {directory.length === 0
      ? <EmptyState compact art={<AppsArt scale={0.6} />} title={t('msg_ch_none_title')} body={t('msg_ch_none_body')} action={{ label: t('msg_ch_create'), onClick: onCreate }} />
      : shown.length === 0
        ? <EmptyState compact art={<NoMatchArt scale={0.55} />} title={t('msg_ch_no_match')} />
        : <Box component="ul" sx={{ m: 0, p: 0 }}>
            {shown.map(e => <Box component="li" key={e.id} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 1, borderRadius: 2, '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
              <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary }}><HashIcon sx={{ fontSize: 18 }} /></Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={600} noWrap>#{e.name}</Typography>
                <Typography variant="caption" color="text.secondary" noWrap component="p">
                  {[e.joined ? t('msg_ch_joined') : '', e.members ? t('msg_ch_members_count', { count: e.members }) : ''].filter(Boolean).join(' · ')}
                  {e.topic && <>{e.joined || e.members ? ' · ' : ''}<bdi>{e.topic}</bdi></>}
                </Typography>
              </Box>
              {e.joined
                ? <Button size="small" onClick={() => onOpen(e.id)} aria-label={`${t('msg_ch_open')} #${e.name}`} sx={{ borderRadius: 999, px: 2, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }}>{t('msg_ch_open')}</Button>
                : <Button size="small" variant="contained" disabled={!!busy} onClick={() => void join(e.id)} aria-label={`${t('msg_join')} #${e.name}`} sx={{ borderRadius: 999, px: 2 }}>{t('msg_join')}</Button>}
            </Box>)}
          </Box>}
    {directory.length > 0 && <Button startIcon={<AddIcon />} onClick={onCreate} sx={{ mt: 1.5, borderRadius: 999 }}>{t('msg_ch_create')}</Button>}
  </BottomSheet>
}

// ── Channel details ──────────────────────────────────────────────────────────

export type DetailsSection = 'about' | 'members'

export function ChannelDetailsSheet ({ open, onClose, chat, messenger, me, nameOf, faceOf, section, onInvite, onLeave, isDefault }: {
  open: boolean; onClose: () => void; chat: ChatSummary; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf
  section: DetailsSection; onInvite: () => void; onLeave: () => void
  /** one of its workspace's default channels: new members join it by themselves */
  isDefault?: boolean
}) {
  const { t } = useTranslation()
  const x = chat.x
  const [tab, setTab] = useState<DetailsSection>(section)
  const name = useDraft(x?.name ?? '', [open, chat.id])
  const topic = useDraft(x?.topic ?? '', [open, chat.id])
  useEffect(() => { if (open) setTab(section) }, [open, chat.id, section])
  const admin = !!x?.admins.includes(me)
  /** Saves only what was typed in, so another admin's change made meanwhile stays. */
  const save = () => {
    if (!admin || !x) return
    const patch: { name?: string; topic?: string } = {}
    const clean = channelName(name.text)
    if (name.edited() && clean && clean !== x.name) patch.name = clean
    if (topic.edited() && topic.text.trim() !== (x.topic ?? '')) patch.topic = topic.text
    name.saved(); topic.saved()
    if (Object.keys(patch).length) void messenger.updateSpace(chat.id, patch).catch(fail)
  }
  const close = () => { save(); onClose() }
  const icon = <Box aria-hidden sx={{ width: 32, height: 32, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary }}>{x?.private ? <LockClosedOutlineIcon sx={{ fontSize: 16 }} /> : <HashIcon sx={{ fontSize: 16 }} />}</Box>
  return <BottomSheet open={open} onClose={close} title={`#${x?.name ?? chat.name ?? ''}`} icon={icon} width="xs">
    <Tabs value={tab} onChange={(_e, v) => { save(); setTab(v) }} variant="fullWidth" sx={{ mb: 2, minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 600 } }}>
      <Tab value="about" label={t('msg_ch_details')} />
      <Tab value="members" label={t('msg_ch_members_count', { count: chat.persons.length })} />
    </Tabs>
    {tab === 'about'
      ? <>
          <TextField fullWidth size="small" label={t('msg_ch_name')} value={name.text} onChange={event => name.change(event.target.value)} onBlur={save} disabled={!admin} inputProps={{ maxLength: 80, spellCheck: false }}
            InputProps={{ startAdornment: <InputAdornment position="start"><HashIcon fontSize="small" /></InputAdornment> }}
            helperText={admin && channelName(name.text) && channelName(name.text) !== name.text.trim() ? `#${channelName(name.text)}` : ' '} sx={{ mb: 1 }} />
          <TextField fullWidth size="small" multiline maxRows={4} label={t('msg_ch_topic')} value={topic.text} onChange={event => topic.change(event.target.value)} onBlur={save} disabled={!admin} inputProps={{ maxLength: 250 }}
            helperText={admin ? ' ' : t('msg_ch_admins_only')} sx={{ mb: 1 }} />
          <SettingRow id="msg-ch-mute" title={t('msg_mute')} hint={t('msg_mute_hint')}>
            <Switch checked={!!chat.muted} onChange={event => { void messenger.setMuted(chat.id, event.target.checked).catch(fail) }} inputProps={{ 'aria-labelledby': 'msg-ch-mute-title', 'aria-describedby': 'msg-ch-mute-hint' }} />
          </SettingRow>
          {x?.private && <Stack direction="row" alignItems="center" gap={1} sx={{ py: 1 }}>
            <LockClosedOutlineIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
            <Typography variant="caption" color="text.secondary">{t('msg_ch_private_hint')}</Typography>
          </Stack>}
          {isDefault && <Stack direction="row" alignItems="center" gap={1} sx={{ py: 1 }}>
            <PeopleOutlineIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
            <Typography variant="caption" color="text.secondary">{t('msg_ch_default')}</Typography>
          </Stack>}
        </>
      : <>
          <Button startIcon={<AddIcon />} onClick={onInvite} disabled={chat.state !== 'active' || !!x?.archived} sx={{ mb: 1, borderRadius: 999 }}>{t('msg_invite_people')}</Button>
          <MembersList chat={chat} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} removeLabel={t('msg_ch_remove_person')} onNavigate={close} />
        </>}
    <Box sx={{ pt: 2, mt: 1, borderTop: '1px solid', borderColor: theme => theme.tokens.separator }}>
      <Button color="error" startIcon={<LogOutOutlineIcon />} onClick={onLeave} sx={{ borderRadius: 999 }}>{t('msg_ch_leave')}</Button>
    </Box>
  </BottomSheet>
}
