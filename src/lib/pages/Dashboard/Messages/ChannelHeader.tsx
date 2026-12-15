/**
 * A channel's header: "# name" (a lock for a private one), its topic under it, Pinned (when
 * anything is), the members' faces and count (which open the members), and its menu: Channel details, Members, Invite people,
 * Mute, Copy link, Archive channel (admins), Leave channel.
 */
import type { ReactNode } from 'react'
import { Box, IconButton, Stack, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { ArchiveOutlineIcon, ArrowBackIcon, CopyOutlineIcon, EllipsisHorizontalIcon, InformationCircleOutlineIcon, LockClosedOutlineIcon, LogOutOutlineIcon, NotificationsOffOutlineIcon, NotificationsOutlineIcon, PeopleOutlineIcon, PersonAddOutlineIcon } from '../../../components/icons'
import type { ChatSummary, Messenger } from '../../../services/messaging/messenger'
import { toast } from '../../../utils/toast'
import { RowMenu, useRowMenu, type RowMenuItem } from '../RowMenu'
import type { DetailsSection } from './ChannelSheets'
import { HashIcon } from './messageIcons'
import { channelLinkUrl } from './messagesModel'
import { PersonAvatar, type FaceOf } from './PersonAvatar'
import { friendlyError } from './errors'

export default function ChannelHeader ({ chat, messenger, me, faceOf, onBack, onDetails, onInvite, onArchive, onLeave, pinned }: {
  chat: ChatSummary; messenger: Messenger; me: string; faceOf: FaceOf
  /** the Pinned button (PinnedButton.tsx), beside the members */
  pinned?: ReactNode
  onBack?: () => void
  onDetails: (section: DetailsSection) => void
  onInvite: () => void
  /** archive (asks first) or bring back */
  onArchive: (archive: boolean) => void
  onLeave: () => void
}) {
  const { t } = useTranslation()
  const menu = useRowMenu<string>()
  const x = chat.x
  const name = x?.name ?? chat.name ?? ''
  const admin = !!x?.admins.includes(me)
  const active = chat.state === 'active'
  const fail = (error: unknown) => toast.error(friendlyError(error))
  const faces = [...chat.persons].sort((a, b) => Number(a === me) - Number(b === me)).slice(0, 3)

  const items = (): RowMenuItem[] => [
    { label: t('msg_ch_details'), icon: <InformationCircleOutlineIcon />, onClick: () => onDetails('about') },
    { label: t('msg_members'), icon: <PeopleOutlineIcon />, onClick: () => onDetails('members') },
    ...(active && !x?.archived ? [{ label: t('msg_invite_people'), icon: <PersonAddOutlineIcon />, onClick: onInvite }] : []),
    { label: chat.muted ? t('msg_unmute') : t('msg_mute'), icon: chat.muted ? <NotificationsOutlineIcon /> : <NotificationsOffOutlineIcon />, onClick: () => { void messenger.setMuted(chat.id, !chat.muted).catch(fail) } },
    ...(x?.ws ? [{ label: t('msg_copy_link'), icon: <CopyOutlineIcon />, copy: () => channelLinkUrl(x.ws!, chat.id), dividerAfter: true }] : []),
    ...(admin && active ? [{ label: x?.archived ? t('msg_ch_unarchive') : t('msg_ch_archive'), icon: <ArchiveOutlineIcon />, onClick: () => onArchive(!x?.archived) }] : []),
    { label: t('msg_ch_leave'), icon: <LogOutOutlineIcon />, danger: true, onClick: onLeave },
  ]

  return <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, minHeight: 64 }}>
    {onBack && <IconButton onClick={onBack} aria-label={t('back_button')} sx={{ ml: -0.5 }}><ArrowBackIcon /></IconButton>}
    <Box component="button" type="button" onClick={() => onDetails('about')} sx={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0, borderRadius: 1, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
      <Stack direction="row" alignItems="center" gap={0.5}>
        {x?.private
          ? <LockClosedOutlineIcon titleAccess={t('msg_ch_private')} sx={{ fontSize: 17, flexShrink: 0 }} />
          : <HashIcon aria-hidden sx={{ fontSize: 18, flexShrink: 0 }} />}
        <Typography component="h2" variant="subtitle1" fontWeight={700} noWrap>{name}</Typography>
        {x?.archived && <ArchiveOutlineIcon titleAccess={t('msg_ch_archived')} sx={{ fontSize: 15, color: 'text.secondary', flexShrink: 0, ml: 0.5 }} />}
        {chat.muted && <NotificationsOffOutlineIcon titleAccess={t('msg_muted')} sx={{ fontSize: 15, color: 'text.secondary', flexShrink: 0, ml: 0.5 }} />}
      </Stack>
      {/* Isolated, so a topic in a right-to-left script doesn't reorder what's around it. */}
      {x?.topic && <Typography variant="caption" color="text.secondary" noWrap title={x.topic} dir="auto" sx={{ display: 'block', unicodeBidi: 'isolate' }}>{x.topic}</Typography>}
    </Box>
    {pinned}
    <Tooltip title={t('msg_members')}>
      <Box component="button" type="button" onClick={() => onDetails('members')} aria-label={`${t('msg_members')}: ${t('msg_ch_members_count', { count: chat.persons.length })}`}
        sx={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 0.75, pl: 0.5, pr: 1, py: 0.5, borderRadius: 999, border: '1px solid', borderColor: theme => theme.tokens.separator,
          '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&:focus-visible': { outline: theme => `3px solid ${theme.tokens.focusRing}` } }}>
        <Stack direction="row" aria-hidden sx={{ '& > *:not(:first-of-type)': { ml: -0.75 } }}>
          {faces.map(person => <Box key={person} sx={{ borderRadius: '50%', display: 'flex', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}` }}><PersonAvatar person={person} me={me} size={22} faceOf={faceOf} /></Box>)}
        </Stack>
        <Typography variant="caption" fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>{chat.persons.length}</Typography>
      </Box>
    </Tooltip>
    <Tooltip title={t('msg_more')}><IconButton onClick={event => menu.openFrom(chat.id, event.currentTarget)} aria-label={t('msg_chat_actions', { name: `#${name}` })} aria-haspopup="menu" aria-expanded={!!menu.opened || undefined}><EllipsisHorizontalIcon /></IconButton></Tooltip>
    <RowMenu menu={menu} label={t('msg_chat_actions', { name: `#${name}` })} items={items} />
  </Stack>
}
