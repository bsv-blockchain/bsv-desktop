/**
 * Workspaces' sheets:
 *
 * - Start a workspace.
 * - Join with a link: a preview of the workspace (its picture when this device knows it, its
 *   name, who invited you, whether they have to let you in), then waiting, then "You're in".
 * - Invite to <workspace>: two tabs. People (contacts or a pasted identifier, and who's in so far,
 *   joined or invited) and Link (QR code, copy, how long it works, approval, and the workspace's
 *   links, each of which can be stopped). Channels and group chats use Invite people alone.
 * - Workspace settings: picture, name, about and default channels beside the members (two columns
 *   on a wide window, two tabs on a narrow one), with Leave pinned at the bottom.
 * - The people waiting at one of your links ("X asks to join", Let in / Turn away).
 *
 * The secret of an invite link lives only in the link: the workspace keeps a hash. So a link can
 * be copied again only on the computer that made it, while this window is open (`madeHere`).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Button, Checkbox, Chip, Divider, IconButton, InputAdornment, MenuItem, Stack, Switch, Tab, Tabs, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { HandshakeArt } from '../../../components/art/HandshakeArt'
import { HelloArt } from '../../../components/art/HelloArt'
import { AddIcon, CheckmarkCircleIcon, CheckmarkIcon, CopyOutlineIcon, EllipsisHorizontalIcon, ImageOutlineIcon, LinkOutlineIcon, LogOutOutlineIcon, PencilOutlineIcon, PersonAddOutlineIcon, RemoveCircleOutlineIcon, SearchIcon, ShieldCheckmarkOutlineIcon, TrashOutlineIcon, WarningOutlineIcon } from '../../../components/icons'
import { ContactsArt } from '../../../components/art/ContactsArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { ArrowDownLeftIcon, ArrowUpRightIcon } from '../../../components/icons/moneyArrows'
import { chatPayPath, useMessages } from '../../../services/messaging/messagingStore'
import { sha256Hex } from '../../../services/messaging/seal'
import { inviteLinkUrl, parseInviteLink, workspaceName } from '../../../services/messaging/spaces'
import type { ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { toast, toastCopied } from '../../../utils/toast'
import ContactAvatar from '../Contacts/ContactAvatar'
import { findContact } from '../Contacts/contactsModel'
import { useContacts } from '../Contacts/useContacts'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import { AgentTag, useIsAgent } from './agents'
import { HashIcon } from './messageIcons'
import { LINK_DAYS, oneAtATime, parseChannelLink, toggleDefault } from './messagesModel'
import { formatWith, shortKey, usePersonNames } from './names'
import { PersonLabel, PersonTrigger, usePersonCard } from './PersonName'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { WorkspaceBadge } from './Rail'
import { WorkspaceWaitingState } from './StateScreens'
import { pictureToIcon } from './workspaceIcon'
import { ChosenNameHint } from './YourName'
import { friendlyError } from './errors'
import ConfirmDialog from './ConfirmDialog'

const IDENTITY_KEY = /^0[23][0-9a-f]{64}$/i
const fail = (error: unknown) => toast.error(friendlyError(error))
const soft = { borderRadius: '14px', bgcolor: (theme: any) => theme.tokens.fillSecondary, color: 'text.primary' }
const pill = { '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: (theme: any) => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }
const tag = { px: 0.875, py: 0.125, borderRadius: 999, fontSize: 11, fontWeight: 700, lineHeight: 1.5, flexShrink: 0, bgcolor: (theme: any) => theme.tokens.fillSecondary }

/** Links made on this computer since it opened: hash → the link, so they can be copied again. */
const madeHere = new Map<string, string>()

export async function copyText (text: string, t: (key: string) => string, message?: string) {
  try { await navigator.clipboard.writeText(text); toastCopied(true, t, message) } catch { toastCopied(false, t) }
}

const wsTitle = (ws?: { x?: { name: string }; name?: string }) => ws?.x?.name ?? ws?.name ?? ''

/**
 * A text field of a sheet that saves when it closes or loses focus (a name, a topic, an about).
 * Until you type in it, it follows the value as it changes (another admin renames the channel
 * while the sheet is open), and saving leaves it alone: only a field you actually edited is
 * sent, so closing the sheet never puts back what someone else just changed.
 */
export function useDraft (value: string, reset: readonly unknown[]) {
  const [text, setText] = useState(value)
  const edited = useRef(false)
  useEffect(() => { edited.current = false; setText(value) }, reset) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!edited.current) setText(value) }, [value])
  return {
    text,
    change: (next: string) => { edited.current = true; setText(next) },
    /** whether it was typed in since it was opened or last saved */
    edited: () => edited.current,
    /** saved (or nothing to save): it follows the value again */
    saved: () => { edited.current = false },
  }
}

/** Who's joined a chat (one of their devices is in it) and who's only been invited, read as people come and go. */
type MemberDetail = { joined: boolean; admin: boolean; devices: number; unknown?: boolean }

/**
 * Who's in a chat as its group says: joined or only invited, and anyone in the group who isn't on
 * its list (a person, or a device nobody introduced), who is shown, never hidden.
 */
function useMemberDetails (messenger: Messenger, chat: ChatSummary, enabled = true) {
  const [details, setDetails] = useState<Map<string, MemberDetail> | null>(null)
  const [tick, setTick] = useState(0)
  const key = `${chat.id}|${chat.persons.join(',')}|${chat.state}|${tick}`
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void messenger.memberDetails(chat.id).then(list => { if (alive) setDetails(new Map(list.map(d => [d.person, { joined: d.joined, admin: d.admin, devices: d.devices, ...(d.unknown ? { unknown: true } : {}) }]))) }, () => {})
    return () => { alive = false }
  }, [key, enabled, messenger]) // eslint-disable-line react-hooks/exhaustive-deps
  return { map: details ?? new Map<string, MemberDetail>(), reload: () => setTick(n => n + 1) }
}

// ── Start a workspace ────────────────────────────────────────────────────────

export function StartWorkspaceSheet ({ open, onClose, messenger, onStarted }: { open: boolean; onClose: () => void; messenger: Messenger; onStarted: (ws: string) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setName('') }, [open])
  const clean = workspaceName(name)
  const start = async () => {
    if (!clean || busy) return
    setBusy(true)
    try { onStarted(await messenger.createWorkspace(clean)) } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('msg_ws_start')} description={t('msg_ws_start_body')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={!clean || busy} onClick={() => void start()}>{t('msg_ws_start_action')}</Button>}>
    <TextField fullWidth autoFocus label={t('msg_ws_name')} value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: 60 }}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void start() } }} />
  </BottomSheet>
}

// ── Join with a link ─────────────────────────────────────────────────────────

/** The workspace's channel to open first: #general, else its first default, else its first channel. */
export function firstChannel (messenger: Messenger, ws: string): ChatSummary | undefined {
  const channels = messenger.channelsOf(ws).filter(c => c.state === 'active')
  const defaults = messenger.chat(ws)?.x?.defaults ?? []
  return channels.find(c => (c.x?.name ?? c.name) === 'general') ?? channels.find(c => defaults.includes(c.id)) ?? channels[0]
}

/**
 * Paste an invite link to ask its maker to let you in: a preview first, then the waiting state,
 * then "You're in", which opens the workspace's first channel. A channel link (Copy link in a
 * channel) opens the channel instead, for people already in its workspace.
 */
export function JoinLinkSheet ({ open, onClose, messenger, onJoined, onOpenChannel }: { open: boolean; onClose: () => void; messenger: Messenger; onJoined: (ws: string) => void; onOpenChannel: (chat: string, ws: string) => void }) {
  const { t } = useTranslation()
  const nameOf = usePersonNames()
  const { snapshot } = useMessages()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  /** the workspace asked to join, once Join is pressed */
  const [joined, setJoined] = useState('')
  useEffect(() => { if (open) { setText(''); setTried(false); setJoined('') } }, [open])
  const invite = parseInviteLink(text)
  const channel = invite ? undefined : parseChannelLink(text)
  const valid = !!invite || (!!channel && messenger.chat(channel.ws)?.state === 'active')
  const me = snapshot.me?.w ?? ''
  const known = invite ? messenger.chat(invite.ws) : undefined
  const already = known?.state === 'active' && known.x?.kind === 'workspace'
  const target = joined ? snapshot.chats.find(c => c.id === joined) : undefined
  const workspace = wsTitle(target) || invite?.name || wsTitle(known) || t('msg_ws_workspaces')
  const join = async () => {
    setTried(true)
    if (!valid || busy) return
    if (already && invite) { setJoined(invite.ws); return }
    setBusy(true)
    try {
      if (invite) { await messenger.joinWithLink(invite); setJoined(invite.ws) } else if (channel) {
        const meta = messenger.chat(channel.chat)
        if (!meta || meta.state === 'left' || meta.state === 'declined') await messenger.joinChannel(channel.chat)
        onOpenChannel(channel.chat, channel.ws)
      }
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  const openWorkspace = () => {
    const first = firstChannel(messenger, joined)
    if (first) onOpenChannel(first.id, joined); else onJoined(joined)
  }
  const showError = tried || (text.trim().length > 20 && !valid)

  // After Join: waiting until a device of the link's maker lets this one in, then "You're in".
  if (joined && target?.state === 'active') {
    const first = firstChannel(messenger, joined)
    return <BottomSheet open={open} onClose={() => { onClose(); onJoined(joined) }} width="xs" title={t('msg_ws_join_link')}
      actions={<Button variant="contained" size="large" fullWidth onClick={openWorkspace}>{first ? t('msg_join_open_channel', { name: first.x?.name ?? first.name ?? '' }) : t('msg_ch_open')}</Button>}>
      <EmptyState art={<HelloArt />} title={t('msg_join_done_title', { workspace })} body={target.x?.about ? <bdi style={{ whiteSpace: 'pre-wrap' }}>{target.x.about}</bdi> : t('msg_join_done_body')} />
    </BottomSheet>
  }
  if (joined) {
    const maker = target?.knockedTo ?? invite?.by ?? ''
    return <BottomSheet open={open} onClose={() => { onClose(); onJoined(joined) }} width="xs" title={t('msg_ws_join_link')}
      actions={<Button size="large" fullWidth onClick={() => { onClose(); onJoined(joined) }} sx={{ ...soft, minHeight: 44 }}>{t('sheet_close')}</Button>}>
      <WorkspaceWaitingState workspace={workspace} name={nameOf(maker)} approval={target?.knockApproval ?? invite?.approve}
        you={<PersonAvatar person={me} me={me} size={56} />} them={<PersonAvatar person={maker} me={me} size={56} />}
        onCheck={() => { void messenger.refresh().catch(fail) }} />
    </BottomSheet>
  }

  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('msg_ws_join_link')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={!text.trim() || busy} onClick={() => void join()}>{already ? t('msg_ch_open') : t('msg_join')}</Button>}>
    <TextField fullWidth autoFocus multiline minRows={2} label={t('msg_ws_join_field')} value={text} onChange={event => { setText(event.target.value); setTried(false) }}
      error={showError && !valid} helperText={showError && !valid ? t('msg_ws_join_invalid') : ' '} inputProps={{ spellCheck: false }}
      onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void join() } }} />
    {invite && <Stack direction="row" alignItems="center" gap={1.5} aria-live="polite" sx={{ px: 1.5, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
      <WorkspaceBadge id={invite.ws} name={invite.name || wsTitle(known)} icon={known?.x?.icon} size={44} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={700} noWrap>{invite.name || wsTitle(known) || t('msg_ws_workspaces')}</Typography>
        <Stack direction="row" alignItems="center" gap={0.75} sx={{ mt: 0.25 }}>
          <PersonAvatar person={invite.by} size={18} />
          <Typography variant="caption" color="text.secondary" noWrap>{t('msg_join_invited_by', { name: nameOf(invite.by) })}</Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>
          {already ? t('msg_join_already', { workspace: invite.name || wsTitle(known) }) : invite.approve ? t('msg_ws_waiting_body_approval', { name: nameOf(invite.by) }) : t('msg_ws_waiting_body', { name: nameOf(invite.by) })}
        </Typography>
      </Box>
    </Stack>}
  </BottomSheet>
}

// ── Picking people ───────────────────────────────────────────────────────────

/**
 * Contacts (and, first, `nearby`: a channel's workspace members) to tick, with search, and a row
 * for a pasted identifier, ticked. `picked` and the pasted one are what to invite.
 */
function PeoplePicker ({ chat, nearby, picked, onPicked, search, onSearch }: { chat: ChatSummary; nearby: string[]; picked: string[]; onPicked: (list: string[]) => void; search: string; onSearch: (s: string) => void }) {
  const { t } = useTranslation()
  const { contacts } = useContacts()
  const nameOf = usePersonNames()
  const q = search.trim().toLowerCase()
  const pasted = IDENTITY_KEY.test(search.trim()) ? search.trim().toLowerCase() : ''
  const inChat = new Set(chat.persons)
  const people = useMemo(() => {
    const near = nearby.filter(p => !inChat.has(p))
    const fromContacts = contacts.filter(c => c.kind === 'identity' && !inChat.has(c.recipient) && !near.includes(c.recipient)).map(c => c.recipient)
    return { near, fromContacts }
  }, [nearby, contacts, chat.persons]) // eslint-disable-line react-hooks/exhaustive-deps
  const matches = (key: string) => !q || nameOf(key).toLowerCase().includes(q) || key.toLowerCase().includes(q)
  const near = people.near.filter(matches)
  const fromContacts = people.fromContacts.filter(matches)
  const pastedRow = pasted && !inChat.has(pasted) && !near.includes(pasted) && !fromContacts.includes(pasted) ? pasted : ''
  const toggle = (key: string) => onPicked(picked.includes(key) ? picked.filter(k => k !== key) : [...picked, key])
  const row = (key: string) => <Box component="li" key={key} sx={{ listStyle: 'none' }}>
    <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.75, borderRadius: 2, cursor: 'pointer', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
      <PersonAvatar person={key} size={32} faceOf={k => findContact(contacts, k)?.avatarURL || undefined} />
      <PersonLabel person={key} nameOf={nameOf} variant="body2" fontWeight={600} sx={{ flex: 1 }} />
      <Checkbox checked={picked.includes(key)} onChange={() => toggle(key)} inputProps={{ 'aria-label': nameOf(key) }} />
    </Box>
  </Box>
  const heading = (text: string) => <Typography variant="overline" color="text.secondary" component="h3" sx={{ display: 'block', px: 1, mt: 1 }}>{text}</Typography>
  return <>
    <TextField size="small" fullWidth autoFocus value={search} onChange={event => onSearch(event.target.value)} placeholder={t('msg_new_chat_search')} inputProps={{ 'aria-label': t('msg_new_chat_search') }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ mb: 1, ...pill }} />
    {pastedRow && <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 1, py: 0.75 }}>
      <ContactAvatar contact={{ name: '', recipient: pastedRow, kind: 'identity' }} size={32} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <PersonLabel person={pastedRow} nameOf={nameOf} variant="body2" fontWeight={600} />
        <Typography variant="caption" color="text.secondary">{t('msg_new_chat_pasted_row')}</Typography>
      </Box>
      <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 24, mr: 1 }} />
    </Stack>}
    {near.length > 0 && <>{heading(t('msg_invite_in_ws'))}<Box component="ul" sx={{ m: 0, p: 0 }}>{near.map(row)}</Box></>}
    {fromContacts.length > 0 && <>{near.length > 0 && heading(t('msg_invite_contacts'))}<Box component="ul" sx={{ m: 0, p: 0 }}>{fromContacts.map(row)}</Box></>}
    {!near.length && !fromContacts.length && !pastedRow && (q
      ? <EmptyState compact art={<NoMatchArt scale={0.55} />} title={t('msg_new_chat_no_match')} />
      : <EmptyState compact art={<ContactsArt scale={0.55} />} title={t('msg_invite_none_title')} body={t('msg_invite_none_body')} />)}
  </>
}

/** Who to invite: the ticked people and a pasted identifier. */
const toInvite = (picked: string[], search: string, chat: ChatSummary): string[] => {
  const pasted = IDENTITY_KEY.test(search.trim()) ? search.trim().toLowerCase() : ''
  return [...new Set([...picked, ...(pasted && !chat.persons.includes(pasted) ? [pasted] : [])])]
}

function useInvite (messenger: Messenger, chat: ChatSummary, onDone: () => void) {
  const { t } = useTranslation()
  const nameOf = usePersonNames()
  const [busy, setBusy] = useState(false)
  const invite = async (persons: string[]) => {
    if (!persons.length || busy) return
    setBusy(true)
    try {
      await messenger.addPeople(chat.id, persons)
      toast.success(persons.length === 1 ? t('msg_added', { name: nameOf(persons[0]) }) : t('msg_invited_count', { count: persons.length }))
      onDone()
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return { busy, invite }
}

// ── Invite people (channels and group chats) ─────────────────────────────────

export function InvitePeopleSheet ({ open, onClose, messenger, chat, title, nearby = [] }: {
  open: boolean; onClose: () => void; messenger: Messenger; chat: ChatSummary; title?: string
  /** people to offer first (a channel's workspace members) */
  nearby?: string[]
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<string[]>([])
  const [search, setSearch] = useState('')
  useEffect(() => { if (open) { setPicked([]); setSearch('') } }, [open])
  const { busy, invite } = useInvite(messenger, chat, onClose)
  const all = toInvite(picked, search, chat)
  return <BottomSheet open={open} onClose={onClose} busy={busy} title={title ?? t('msg_invite_people')} width="xs"
    actions={<Button variant="contained" size="large" fullWidth disabled={!all.length || busy} onClick={() => void invite(all)}>{t('msg_invite_action')}</Button>}>
    <PeoplePicker chat={chat} nearby={nearby} picked={picked} onPicked={setPicked} search={search} onSearch={setSearch} />
  </BottomSheet>
}

// ── Invite to a workspace: People and Link ───────────────────────────────────

export type InviteTab = 'people' | 'link'

export function InviteWorkspaceSheet ({ open, onClose, messenger, ws, me, faceOf, tab: initialTab }: { open: boolean; onClose: () => void; messenger: Messenger; ws: ChatSummary; me: string; faceOf: FaceOf; tab: InviteTab }) {
  const { t } = useTranslation()
  const nameOf = usePersonNames()
  const isAgent = useIsAgent()
  const [tab, setTab] = useState<InviteTab>(initialTab)
  const [picked, setPicked] = useState<string[]>([])
  const [search, setSearch] = useState('')
  useEffect(() => { if (open) { setTab(initialTab); setPicked([]); setSearch('') } }, [open, initialTab])
  const { busy, invite } = useInvite(messenger, ws, onClose)
  const details = useMemberDetails(messenger, ws, open && tab === 'people')
  const all = toInvite(picked, search, ws)
  const workspace = wsTitle(ws)
  const members = [...ws.persons].sort((a, b) => Number(b === me) - Number(a === me) || nameOf(a).localeCompare(nameOf(b)))
  return <BottomSheet open={open} onClose={onClose} busy={busy} width="xs" title={t('msg_invite_to', { workspace })} icon={<WorkspaceBadge id={ws.id} name={workspace} icon={ws.x?.icon} size={32} />}
    actions={tab === 'people' ? <Button variant="contained" size="large" fullWidth disabled={!all.length || busy} onClick={() => void invite(all)}>{t('msg_invite_action')}</Button> : undefined}>
    {ws.x?.about && <Typography variant="body2" color="text.secondary" dir="auto" sx={{ mb: 1.5, textWrap: 'pretty', whiteSpace: 'pre-wrap', unicodeBidi: 'isolate' }}>{ws.x.about}</Typography>}
    <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="fullWidth" sx={{ mb: 2, minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 600 } }}>
      <Tab value="people" label={t('msg_invite_tab_people')} />
      <Tab value="link" label={t('msg_invite_tab_link')} />
    </Tabs>
    {tab === 'people'
      ? <>
          <PeoplePicker chat={ws} nearby={[]} picked={picked} onPicked={setPicked} search={search} onSearch={setSearch} />
          <Divider sx={{ my: 1.5 }} />
          <Typography variant="overline" color="text.secondary" component="h3" sx={{ display: 'block', px: 1 }}>{t('msg_ch_members_count', { count: ws.persons.length })}</Typography>
          <Box component="ul" sx={{ m: 0, p: 0 }}>
            {members.map(person => {
              const joined = details.map.get(person)?.joined !== false
              return <Box component="li" key={person} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, px: 1, py: 0.75 }}>
                {person === me ? <PersonAvatar person={person} me={me} size={28} faceOf={faceOf} /> : <PersonTrigger person={person} nameOf={nameOf} focusable={false}><PersonAvatar person={person} me={me} size={28} faceOf={faceOf} /></PersonTrigger>}
                <Stack direction="row" alignItems="center" gap={0.75} sx={{ flex: 1, minWidth: 0 }}><PersonLabel person={person} self={person === me} nameOf={nameOf} interactive variant="body2" fontWeight={600} />{isAgent(person) && <AgentTag />}</Stack>
                <Box component="span" sx={{ ...tag, color: joined ? 'text.secondary' : 'text.primary', bgcolor: theme => (joined ? 'transparent' : theme.tokens.fillSecondary) }}>{joined ? t('msg_ch_joined') : t('msg_member_invited')}</Box>
              </Box>
            })}
          </Box>
        </>
      : <LinkPanel open={open} messenger={messenger} ws={ws} me={me} nameOf={nameOf} />}
  </BottomSheet>
}

/** The Link tab: make a link (approval, how long it works), its QR code and copy; the workspace's links, each of which can be stopped. */
function LinkPanel ({ open, messenger, ws, me, nameOf }: { open: boolean; messenger: Messenger; ws: ChatSummary; me: string; nameOf: (key: string) => string }) {
  const { t, i18n } = useTranslation()
  const [approve, setApprove] = useState(false)
  const [days, setDays] = useState<number | null>(7)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  useEffect(() => { if (open) { setMade(null); setApprove(false); setDays(7) } }, [open])
  const admin = !!ws.x?.admins.includes(me)
  const nowIso = new Date().toISOString()
  const links = (ws.links ?? []).filter(l => !l.revoked && (!l.until || l.until > nowIso))
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }), [i18n.language])
  const create = async () => {
    setBusy(true)
    try {
      const link = await messenger.createInviteLink(ws.id, { approve, ...(days ? { days } : {}) })
      const url = inviteLinkUrl(link)
      madeHere.set(sha256Hex(link.token), url)
      setMade(url)
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  const stop = async (h: string) => {
    try { await messenger.revokeInviteLink(ws.id, h); if (made && madeHere.get(h) === made) setMade(null) } catch (error) { fail(error) }
  }
  const daysLabel = (d: number | null) => (d === null ? t('msg_ws_link_forever') : d === 30 ? t('msg_keep_30_days') : t('msg_keep_days', { count: d }))
  const workspace = wsTitle(ws)
  return <>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('msg_ws_link_body', { workspace })}</Typography>
    {made
      ? <Stack alignItems="center" gap={1.5} sx={{ mb: 2 }}>
          {/* QR codes stay dark on a white tile in both modes so they scan. */}
          <Box sx={{ display: 'inline-flex', p: 2, bgcolor: '#fff', borderRadius: 3 }}><QRCodeSVG value={made} size={200} level="M" marginSize={1} role="img" aria-label={t('msg_ws_link_qr', { workspace })} /></Box>
          <TextField size="small" fullWidth value={made} inputProps={{ readOnly: true, 'aria-label': t('msg_ws_invite_link'), spellCheck: false }} onFocus={event => event.target.select()} sx={{ '& input': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 } }} />
          <Stack direction="row" gap={1} sx={{ width: '100%' }}>
            <Button fullWidth onClick={() => setMade(null)} sx={{ ...soft, minHeight: 44 }}>{t('msg_ws_link_another')}</Button>
            <Button fullWidth variant="contained" startIcon={<CopyOutlineIcon />} onClick={() => void copyText(made, t, t('msg_link_copied'))} sx={{ borderRadius: '14px', minHeight: 44 }}>{t('msg_copy_link')}</Button>
          </Stack>
        </Stack>
      : <Box sx={{ mb: 2 }}>
          <SettingRow id="msg-link-approve" title={t('msg_ws_approve')} hint={t('msg_ws_approve_hint')}>
            <Switch checked={approve} onChange={event => setApprove(event.target.checked)} inputProps={{ 'aria-labelledby': 'msg-link-approve-title', 'aria-describedby': 'msg-link-approve-hint' }} />
          </SettingRow>
          <Stack direction="row" alignItems="center" gap={2} sx={{ py: 1 }}>
            <Typography variant="body2" fontWeight={600} id="msg-link-days" sx={{ flex: 1 }}>{t('msg_ws_link_lasts')}</Typography>
            <TextField select size="small" value={String(days)} onChange={event => setDays(event.target.value === 'null' ? null : Number(event.target.value))} SelectProps={{ inputProps: { 'aria-labelledby': 'msg-link-days' } }} sx={{ minWidth: 170 }}>
              {LINK_DAYS.map(d => <MenuItem key={String(d)} value={String(d)}>{daysLabel(d)}</MenuItem>)}
            </TextField>
          </Stack>
          <Button fullWidth variant="contained" size="large" startIcon={<LinkOutlineIcon />} disabled={busy} onClick={() => void create()} sx={{ mt: 1 }}>{t('msg_ws_create_link')}</Button>
        </Box>}

    <Divider sx={{ mb: 1.5 }} />
    <Typography variant="overline" color="text.secondary" component="h3">{t('msg_ws_links_title')}</Typography>
    {links.length === 0
      ? <EmptyState compact art={<HandshakeArt mode="person" scale={0.5} />} title={t('msg_ws_no_links')} />
      : <Box component="ul" sx={{ m: 0, p: 0 }}>
          {links.map(l => {
            const again = madeHere.get(l.h)
            const canStop = l.by === me || admin
            const details = [l.by === me ? t('msg_ws_link_made_by_you') : t('msg_ws_link_made_by', { name: nameOf(l.by) }), l.approve ? t('msg_ws_link_needs_approval') : '', l.until ? t('msg_ws_link_until', { date: formatWith(dateFormat, new Date(l.until)) }) : t('msg_ws_link_until_stopped')].filter(Boolean)
            return <Box component="li" key={l.h} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 1 }}>
              <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary }}><LinkOutlineIcon sx={{ fontSize: 18 }} /></Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={600} noWrap>{details[0]}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{details.slice(1).join(' · ')}</Typography>
              </Box>
              {again && <Tooltip title={t('msg_copy_link')}><IconButton size="small" aria-label={t('msg_copy_link')} onClick={() => void copyText(again, t, t('msg_link_copied'))}><CopyOutlineIcon fontSize="small" /></IconButton></Tooltip>}
              {canStop && <Button size="small" color="error" onClick={() => void stop(l.h)} sx={{ borderRadius: 999, flexShrink: 0 }}>{t('msg_ws_link_stop')}</Button>}
            </Box>
          })}
        </Box>}
  </>
}

// ── Members (workspace settings and channel details) ─────────────────────────

/**
 * Who's in a workspace or channel, with how many: admins badged, people who haven't joined yet
 * marked Invited, agents tagged. Admins can make others admin (or not) and remove them. People
 * who aren't saved get Add to contacts; in a channel, anyone can be paid or asked for money.
 */
/** From this many people up, the member list gets a search box. */
const SEARCH_FROM = 8

export function MembersList ({ chat, messenger, me, nameOf, faceOf, removeLabel, onNavigate, actions }: {
  chat: ChatSummary; messenger: Messenger; me: string; nameOf: (key: string) => string; faceOf: FaceOf; removeLabel: string; onNavigate?: () => void
  /** buttons beside the "N members" heading (Invite people, Invite link) */
  actions?: ReactNode
}) {
  const { t } = useTranslation()
  const history = useHistory()
  const card = usePersonCard()
  const { contacts } = useContacts()
  const isAgent = useIsAgent()
  const menu = useRowMenu<string>()
  const details = useMemberDetails(messenger, chat)
  /** Someone (or a device nobody introduced) about to be removed, until the dialog is answered. */
  const [removing, setRemoving] = useState<{ key: string; device?: boolean } | null>(null)
  const confirmRemove = async () => {
    if (!removing) return
    await (removing.device ? messenger.removeUnknownDevice(chat.id, removing.key) : messenger.removePerson(chat.id, removing.key))
    setRemoving(null)
    details.reload()
  }
  const listed = new Set(chat.persons)
  const extra = [...details.map].filter(([key]) => !listed.has(key))
  const [query, setQuery] = useState('')
  useEffect(() => { setQuery('') }, [chat.id])
  const all = messenger.membersOf(chat.id).sort((a, b) => Number(b.person === me) - Number(a.person === me) || Number(b.admin) - Number(a.admin) || nameOf(a.person).localeCompare(nameOf(b.person)))
  const searchable = all.length + extra.length >= SEARCH_FROM
  const needle = searchable ? query.trim().toLowerCase() : ''
  const members = needle ? all.filter(m => (m.person === me ? t('msg_you') : nameOf(m.person)).toLowerCase().includes(needle) || m.person.startsWith(needle)) : all
  const admins = chat.x?.admins ?? []
  const iAmAdmin = admins.includes(me)
  const items = (person: string): RowMenuItem[] => {
    const admin = admins.includes(person)
    const list: RowMenuItem[] = []
    // In a channel: pay someone, and the payment's card lands in the channel (as in a DM).
    if (person !== me && chat.kind === 'channel' && chat.state === 'active' && !chat.x?.archived) {
      list.push({ label: t('msg_pay_person', { name: nameOf(person) }), icon: <ArrowUpRightIcon />, onClick: () => { onNavigate?.(); history.push(chatPayPath(chat.id, person)) } })
      list.push({ label: t('msg_request_from', { name: nameOf(person) }), icon: <ArrowDownLeftIcon />, dividerAfter: true, onClick: () => { onNavigate?.(); history.push(`/dashboard/payments?tab=receive&from=${encodeURIComponent(person)}`) } })
    }
    if (person !== me && card) list.push(findContact(contacts, person)
      ? { label: t('msg_person_rename'), icon: <PencilOutlineIcon />, dividerAfter: iAmAdmin, onClick: () => card.name(person) }
      : { label: t('msg_add_contact'), icon: <PersonAddOutlineIcon />, dividerAfter: iAmAdmin, onClick: () => card.name(person) })
    if (iAmAdmin) {
      list.push(admin
        ? { label: t('msg_remove_admin'), icon: <ShieldCheckmarkOutlineIcon />, disabled: admins.length <= 1, onClick: () => { void messenger.updateSpace(chat.id, { admins: admins.filter(a => a !== person) }).catch(fail) } }
        : { label: t('msg_make_admin'), icon: <ShieldCheckmarkOutlineIcon />, onClick: () => { void messenger.updateSpace(chat.id, { admins: [...admins, person] }).catch(fail) } })
      if (person !== me) list.push({ label: removeLabel, icon: <RemoveCircleOutlineIcon />, danger: true, onClick: () => setRemoving({ key: person }) })
    }
    return list
  }
  return <>
    <Stack direction="row" alignItems="center" gap={0.5}>
      <Typography variant="overline" color="text.secondary" component="h3" sx={{ display: 'block', flex: 1 }}>{t('msg_ch_members_count', { count: all.length + extra.length })}</Typography>
      {actions}
    </Stack>
    {searchable && <TextField fullWidth size="small" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('msg_members_search')} inputProps={{ 'aria-label': t('msg_members_search'), spellCheck: false }}
      InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} sx={{ ...pill, my: 1 }} />}
    {needle && members.length === 0 && <Typography variant="body2" color="text.secondary" role="status" sx={{ py: 1.5 }}>{t('msg_members_no_match', { query: query.trim() })}</Typography>}
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      {members.map(({ person, admin, devices }) => {
        const name = person === me ? t('msg_you') : nameOf(person)
        const hasMenu = items(person).length > 0
        const invited = details.map.get(person)?.joined === false
        return <Box component="li" key={person} {...(hasMenu ? menu.rowProps(person) : {})} tabIndex={hasMenu ? 0 : undefined}
          sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 0.75, borderRadius: 2, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
          <Box sx={{ opacity: invited ? 0.6 : 1, display: 'flex' }}>{person === me ? <PersonAvatar person={person} me={me} size={32} faceOf={faceOf} /> : <PersonTrigger person={person} nameOf={nameOf} focusable={false}><PersonAvatar person={person} me={me} size={32} faceOf={faceOf} /></PersonTrigger>}</Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" alignItems="center" gap={0.75}>
              <PersonLabel person={person} self={person === me} nameOf={nameOf} interactive variant="body2" fontWeight={600} />
              {isAgent(person) && <AgentTag />}
              {admin && <Box component="span" sx={tag}>{t('msg_admin')}</Box>}
              {invited && <Box component="span" sx={{ ...tag, bgcolor: 'transparent', color: 'text.secondary', border: '1px solid', borderColor: 'divider' }}>{t('msg_member_invited')}</Box>}
            </Stack>
            {person !== me && <ChosenNameHint person={person} />}
            {devices > 1 && <Typography variant="caption" color="text.secondary">{t('msg_devices_count', { count: devices })}</Typography>}
          </Box>
          {hasMenu && <Tooltip title={t('msg_more')}><IconButton size="small" aria-label={t('msg_chat_actions', { name })} aria-haspopup="menu" onClick={event => menu.openFrom(person, event.currentTarget)} sx={{ color: 'text.secondary' }}><EllipsisHorizontalIcon fontSize="small" /></IconButton></Tooltip>}
        </Box>
      })}
    </Box>
    {/* In the group but not on its list: a person, or a device nobody introduced. Shown, never hidden. */}
    {extra.length > 0 && <Box component="ul" sx={{ m: 0, p: 0, mt: 0.5 }}>
      {extra.map(([key, d]) => <Box component="li" key={key} sx={{ listStyle: 'none', display: 'flex', alignItems: 'center', gap: 1.5, py: 0.75 }}>
        {d.unknown
          ? <Box aria-hidden sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: theme => alpha(theme.tokens.warning, 0.14), color: 'warning.main' }}><WarningOutlineIcon sx={{ fontSize: 17 }} /></Box>
          : <PersonTrigger person={key} nameOf={nameOf} focusable={false}><PersonAvatar person={key} me={me} size={32} faceOf={faceOf} /></PersonTrigger>}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {d.unknown ? <Typography variant="body2" fontWeight={600} noWrap>{t('msg_member_unknown_device')}</Typography> : <Box><PersonLabel person={key} nameOf={nameOf} interactive variant="body2" fontWeight={600} /></Box>}
          <Typography variant="caption" color="text.secondary" component="p" title={key} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 }}>{shortKey(key)}</Typography>
          <Typography variant="caption" color="warning.main" component="p">{d.unknown ? t('msg_member_unknown_hint') : t('msg_member_unlisted')}</Typography>
        </Box>
        {iAmAdmin && <Button size="small" color="error" onClick={() => setRemoving({ key, device: !!d.unknown })} sx={{ borderRadius: 999, flexShrink: 0 }}>{d.unknown ? t('msg_member_remove_device') : removeLabel}</Button>}
      </Box>)}
    </Box>}
    <RowMenu menu={menu} label={t('msg_chat_actions', { name: menu.opened ? nameOf(menu.opened.item) : '' })} items={items} />
    <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={confirmRemove}
      title={removing?.device ? t('msg_member_remove_device_title') : t('msg_member_remove_title', { name: removing ? nameOf(removing.key) : '' })}
      body={removing?.device ? t('msg_member_remove_device_body') : t('msg_member_remove_body')}
      action={removing?.device ? t('msg_member_remove_device') : removeLabel} />
  </>
}

// ── Workspace settings ───────────────────────────────────────────────────────

/** The workspace's picture: pick a file, see it cut and shrunk, then Save; or Remove. Admins only. */
function PicturePicker ({ ws, messenger, admin }: { ws: ChatSummary; messenger: Messenger; admin: boolean }) {
  const { t } = useTranslation()
  const file = useRef<HTMLInputElement | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setPreview(null) }, [ws.id])
  const current = ws.x?.icon
  const name = wsTitle(ws)
  const choose = async (picked: File | undefined) => {
    if (!picked) return
    setBusy(true)
    try {
      const icon = await pictureToIcon(picked)
      if (icon) setPreview(icon); else toast.error(t('msg_ws_picture_bad'))
    } finally { setBusy(false); if (file.current) file.current.value = '' }
  }
  const save = async (icon: string) => {
    setBusy(true)
    try { await messenger.updateSpace(ws.id, { icon }); setPreview(null) } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return <Stack direction="row" alignItems="center" gap={2} sx={{ mb: 2 }}>
    <WorkspaceBadge id={ws.id} name={name} icon={preview ?? current} size={64} />
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="body2" fontWeight={600}>{t('msg_ws_picture')}</Typography>
      <Typography variant="caption" color="text.secondary" component="p">{admin ? t('msg_ws_picture_hint') : t('msg_ws_admins_only')}</Typography>
      {admin && <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mt: 1 }}>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={event => void choose(event.target.files?.[0])} />
        {preview
          ? <>
              <Button size="small" variant="contained" disabled={busy} onClick={() => void save(preview)} sx={{ borderRadius: 999, px: 2 }}>{t('msg_link_save')}</Button>
              <Button size="small" disabled={busy} onClick={() => setPreview(null)} sx={{ ...soft, borderRadius: 999, px: 1.5 }}>{t('copy_cancel')}</Button>
            </>
          : <>
              <Button size="small" startIcon={<ImageOutlineIcon fontSize="small" />} disabled={busy} onClick={() => file.current?.click()} sx={{ ...soft, borderRadius: 999, px: 1.5 }}>{current ? t('msg_ws_picture_change') : t('msg_ws_picture_choose')}</Button>
              {current && <Button size="small" color="error" disabled={busy} onClick={() => void save('')} sx={{ borderRadius: 999, px: 1.5 }}>{t('msg_ws_picture_remove')}</Button>}
            </>}
      </Stack>}
    </Box>
  </Stack>
}

export function WorkspaceSettingsSheet ({ open, onClose, messenger, ws, me, nameOf, faceOf, onInvite, onInviteLink, onLeave }: {
  open: boolean; onClose: () => void; messenger: Messenger; ws: ChatSummary; me: string; nameOf: (key: string) => string; faceOf: FaceOf
  onInvite: () => void; onInviteLink: () => void; onLeave: () => void
}) {
  const { t } = useTranslation()
  // Wide enough for the settings and the members side by side; narrower, they're two tabs.
  const wide = useMediaQuery('(min-width:900px)')
  const [tab, setTab] = useState<'about' | 'members'>('about')
  useEffect(() => { if (open) setTab('about') }, [open, ws.id])
  const current = wsTitle(ws)
  const name = useDraft(current, [open, ws.id])
  const about = useDraft(ws.x?.about ?? '', [open, ws.id])
  const admin = !!ws.x?.admins.includes(me)
  /** The field whose change just reached the workspace, for a moment ("Saved" under it). */
  const [saved, setSaved] = useState<'name' | 'about' | null>(null)
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(null), 2500)
    return () => clearTimeout(timer)
  }, [saved])
  /** Saves only what was typed in, so another admin's change made meanwhile stays. */
  const save = (field?: 'name' | 'about') => {
    if (!admin) return
    const patch: { name?: string; about?: string } = {}
    const clean = workspaceName(name.text)
    if (name.edited() && clean && clean !== current) patch.name = clean
    if (about.edited() && about.text.trim() !== (ws.x?.about ?? '')) patch.about = about.text
    name.saved(); about.saved()
    if (Object.keys(patch).length) void messenger.updateSpace(ws.id, patch).then(() => { if (field) setSaved(field) }).catch(fail)
  }
  const close = () => { save(); onClose() }
  // Open channels in the directory, any of which new members can join by themselves.
  const directory = open ? messenger.channelDirectory(ws.id).filter(e => !e.archived) : []
  const defaults = ws.x?.defaults ?? []
  // One change at a time, each from the list as saved by then: two chips ticked quickly both count.
  const serial = useMemo(oneAtATime, [ws.id])
  const setDefault = (channel: string, on: boolean) => {
    void serial(() => messenger.updateSpace(ws.id, { defaults: toggleDefault(messenger.chat(ws.id)?.x?.defaults, channel, on) })).catch(fail)
  }
  const savedNote = (field: 'name' | 'about') => saved === field
    ? <Box component="span" role="status" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'success.main' }}><CheckmarkIcon sx={{ fontSize: 14 }} />{t('msg_saved')}</Box>
    : ' '

  const settings = <>
    <PicturePicker ws={ws} messenger={messenger} admin={admin} />
    {admin
      ? <>
          <TextField fullWidth size="small" label={t('msg_ws_name')} value={name.text} onChange={event => name.change(event.target.value)} onBlur={() => save('name')} inputProps={{ maxLength: 60 }}
            helperText={savedNote('name')} sx={{ mb: 1 }} />
          <TextField fullWidth size="small" multiline minRows={2} maxRows={6} label={t('msg_ws_about')} placeholder={t('msg_ws_about_placeholder')} value={about.text} onChange={event => about.change(event.target.value)} onBlur={() => save('about')}
            inputProps={{ maxLength: 500 }} helperText={savedNote('about')} sx={{ mb: 1 }} />
        </>
      // Not an admin: plain text you can read and copy, not boxes that look broken.
      : <>
          <Typography variant="caption" color="text.secondary" component="h3">{t('msg_ws_name')}</Typography>
          <Typography variant="body1" fontWeight={600} sx={{ mb: 1.5, userSelect: 'text', overflowWrap: 'anywhere' }}><bdi>{current}</bdi></Typography>
          <Typography variant="caption" color="text.secondary" component="h3">{t('msg_ws_about')}</Typography>
          <Typography variant="body2" color={ws.x?.about ? 'text.primary' : 'text.secondary'} sx={{ mb: 2, userSelect: 'text', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {ws.x?.about ? <bdi>{ws.x.about}</bdi> : t('msg_ws_about_none')}
          </Typography>
        </>}

    <Typography variant="overline" color="text.secondary" component="h3" id="msg-ws-defaults" sx={{ display: 'block' }}>{t('msg_ws_defaults')}</Typography>
    <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>{t('msg_ws_defaults_hint')}</Typography>
    {admin
      ? directory.length === 0
        ? <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{t('msg_ch_none_title')}</Typography>
        // A row of chips: tap one to make it a default (a check) or not (a #).
        : <Box role="group" aria-labelledby="msg-ws-defaults" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>
            {directory.map(e => {
              const on = defaults.includes(e.id)
              return <Chip key={e.id} clickable aria-pressed={on} onClick={() => setDefault(e.id, !on)}
                icon={on ? <CheckmarkIcon sx={{ fontSize: 16 }} /> : <HashIcon sx={{ fontSize: 15 }} />}
                label={e.name} variant={on ? 'filled' : 'outlined'}
                sx={{ maxWidth: '100%', fontWeight: 600, ...(on ? { bgcolor: 'text.primary', color: 'background.default', '& .MuiChip-icon': { color: 'inherit' }, '&:hover': { bgcolor: 'text.primary', opacity: 0.88 } } : { borderColor: theme => theme.tokens.separator }) }} />
            })}
          </Box>
      : (() => {
          const named = directory.filter(e => defaults.includes(e.id))
          return named.length === 0
            ? <Typography variant="body2" color="text.secondary" sx={{ py: 0.5 }}>{t('msg_ws_defaults_none')}</Typography>
            : <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 1 }}>{named.map(e => <Chip key={e.id} icon={<HashIcon sx={{ fontSize: 15 }} />} label={e.name} sx={{ maxWidth: '100%', fontWeight: 600 }} />)}</Box>
        })()}
  </>

  const inviteButtons = <>
    <Tooltip title={t('msg_invite_people')}><IconButton size="small" aria-label={t('msg_invite_people')} onClick={onInvite}><PersonAddOutlineIcon fontSize="small" /></IconButton></Tooltip>
    <Tooltip title={t('msg_ws_invite_link')}><IconButton size="small" aria-label={t('msg_ws_invite_link')} onClick={onInviteLink}><LinkOutlineIcon fontSize="small" /></IconButton></Tooltip>
  </>
  const members = <MembersList chat={ws} messenger={messenger} me={me} nameOf={nameOf} faceOf={faceOf} removeLabel={t('msg_ws_remove_person')} onNavigate={onClose} actions={inviteButtons} />
  // Nobody else in it: it can be deleted rather than left
  const deletable = messenger.canDeleteWorkspace(ws.id)
  const leave = <Button color="error" startIcon={deletable ? <TrashOutlineIcon /> : <LogOutOutlineIcon />} onClick={onLeave} sx={{ borderRadius: 999, mr: 'auto' }}>{t(deletable ? 'msg_ws_delete' : 'msg_ws_leave')}</Button>

  return <BottomSheet open={open} onClose={close} title={t('msg_ws_settings')} width={wide ? 'lg' : 'xs'} actions={leave}>
    {wide
      ? <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 4, alignItems: 'start' }}>
          <Box>{settings}</Box>
          {/* The members scroll on their own, so a long list never pushes the settings away. */}
          <Box component="section" aria-label={t('msg_ch_members_count', { count: ws.persons.length })}
            sx={{ maxHeight: 'min(60vh, 560px)', overflowY: 'auto', pl: 3, borderLeft: '1px solid', borderColor: theme => theme.tokens.separator }}>{members}</Box>
        </Box>
      : <>
          <Tabs value={tab} onChange={(_e, v) => { save(); setTab(v) }} variant="fullWidth" sx={{ mb: 2, minHeight: 40, '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 600 } }}>
            <Tab value="about" label={t('msg_ws_about')} />
            <Tab value="members" label={t('msg_ch_members_count', { count: ws.persons.length })} />
          </Tabs>
          {tab === 'about' ? settings : members}
        </>}
  </BottomSheet>
}

// ── People waiting at a link ─────────────────────────────────────────────────

/** "X asks to join Y": their face, name and the start of their identifier, with Turn away / Let in (for the link's maker). */
export function KnockCard ({ ws, person, name, workspace, icon, messenger, faceOf }: { ws: string; person: string; name: string; workspace: string; icon?: string; messenger: Messenger; faceOf: FaceOf }) {
  const { t } = useTranslation()
  const nameOf = usePersonNames()
  const [busy, setBusy] = useState(false)
  const answer = async (allow: boolean) => {
    setBusy(true)
    try {
      await messenger.answerKnock(ws, person, allow)
      toast.success(allow ? t('msg_knock_let_in_done', { name, workspace }) : t('msg_knock_turned_away_done', { name }))
    } catch (error) { fail(error) } finally { setBusy(false) }
  }
  return <Box sx={{ mb: 1, px: 1.5, py: 1.25, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Stack direction="row" alignItems="center" gap={0.75} sx={{ mb: 1 }}>
      <WorkspaceBadge id={ws} name={workspace} icon={icon} size={16} />
      <Typography variant="caption" color="text.secondary" noWrap>{workspace}</Typography>
    </Stack>
    <Stack direction="row" alignItems="center" gap={1.25}>
      <PersonTrigger person={person} nameOf={nameOf}><PersonAvatar person={person} size={36} faceOf={faceOf} /></PersonTrigger>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" fontWeight={600} sx={{ textWrap: 'balance' }}>{t('msg_ws_knock', { name, workspace })}</Typography>
        <ChosenNameHint person={person} />
        <Typography variant="caption" color="text.secondary" title={person} sx={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 }}>{shortKey(person)}</Typography>
      </Box>
    </Stack>
    <Stack direction="row" gap={1} sx={{ mt: 1 }}>
      <Button size="small" fullWidth disabled={busy} onClick={() => void answer(false)} sx={{ ...soft, borderRadius: '12px' }}>{t('msg_ws_turn_away')}</Button>
      <Button size="small" fullWidth variant="contained" disabled={busy} onClick={() => void answer(true)} sx={{ borderRadius: '12px' }}>{t('msg_ws_let_in')}</Button>
    </Stack>
  </Box>
}

/** A labelled row of the settings style: a title, a line under it, a control at the end. */
export function SettingRow ({ title, hint, id, children }: { title: string; hint?: string; id: string; children: ReactNode }) {
  return <Stack direction="row" alignItems="center" gap={2} sx={{ py: 1 }}>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="body2" fontWeight={600} id={`${id}-title`}>{title}</Typography>
      {hint && <Typography variant="caption" color="text.secondary" id={`${id}-hint`}>{hint}</Typography>}
    </Box>
    {children}
  </Stack>
}
