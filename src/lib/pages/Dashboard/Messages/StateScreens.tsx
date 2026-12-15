/**
 * What a chat shows in place of its messages while there are none to show: waiting for the other
 * person, waiting for one of your own devices, being set up, nothing said yet, and a chat that
 * has ended. Each is an empty state like the app's others (a picture, a short title, a line of
 * explanation, the one thing to do), centred in the pane. A request is the same layout with
 * Accept and Decline (RequestState, in Thread.tsx). Never a raw key: callers pass names.
 *
 * Workspaces and channels have their own: no workspaces yet, waiting to join a workspace through
 * a link, joining a channel, removed from a channel, the start of a channel, an archived
 * channel's banner, and an empty Threads view.
 */
import type { ReactNode } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { AppsArt } from '../../../components/art/AppsArt'
import { HandshakeArt } from '../../../components/art/HandshakeArt'
import { MessagesArt } from '../../../components/art/MessagesArt'
import { ArchiveOutlineIcon, LockClosedOutlineIcon } from '../../../components/icons'
import { HelloArt } from '../../../components/art/HelloArt'
import { SecuringArt } from '../../../components/art/SecuringArt'

/** Centres a state in the pane, and has screen readers say when it changes (waiting → joining). */
export function StatePane ({ children }: { children: ReactNode }) {
  // Centred when it fits; when the pane is short it scrolls from the top instead of clipping both ends.
  return <Box aria-live="polite" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', p: 2 }}>
    <Box sx={{ my: 'auto', display: 'flex', justifyContent: 'center' }}>{children}</Box>
  </Box>
}

interface Common { compact?: boolean; onCheck?: () => void }

/** This device asked, and they haven't said yes yet. */
export function WaitingState ({ name, compact, onCheck, you, them }: Common & { name: string; you?: ReactNode; them?: ReactNode }) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<HandshakeArt mode="person" scale={compact ? 0.7 : 1} you={you} them={them} />} title={t('msg_state_waiting_title', { name })} body={t('msg_state_waiting_body')}
    action={onCheck ? { label: t('msg_check_now'), onClick: onCheck } : undefined} />
}

/** Another of your devices will add this one. */
export function WaitingDeviceState ({ compact, onFind }: { compact?: boolean; onFind?: () => void }) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<HandshakeArt mode="device" scale={compact ? 0.7 : 1} />} title={t('msg_state_device_title')} body={t('msg_state_device_body')}
    action={onFind ? { label: t('msg_find_devices'), onClick: onFind } : undefined} />
}

/** Accepted: the keys are being swapped. */
export function JoiningState ({ compact, onCheck }: Common) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<SecuringArt scale={compact ? 0.7 : 1} />} title={t('msg_state_joining_title')} body={t('msg_state_joining_body')}
    action={onCheck ? { label: t('msg_check_now'), onClick: onCheck } : undefined} />
}

/** An open chat with nothing in it yet. */
export function HelloState ({ name, group, compact }: { name: string; group: boolean; compact?: boolean }) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<HelloArt scale={compact ? 0.7 : 1} />} title={group ? t('msg_hello_title_group') : t('msg_hello_title_dm', { name })}
    body={group ? t('msg_hello_body_group') : t('msg_hello_body_dm', { name })} />
}

/** A chat you left or turned down. */
export function EndedState ({ kind, onNewChat }: { kind: 'left' | 'declined'; onNewChat?: () => void }) {
  const { t } = useTranslation()
  return <EmptyState art={<HandshakeArt mode="ended" />} title={kind === 'left' ? t('msg_state_left_title') : t('msg_state_declined_title')} body={kind === 'left' ? t('msg_state_left_body') : t('msg_state_declined_body')}
    action={onNewChat ? { label: t('msg_new_chat'), onClick: onNewChat } : undefined} />
}

// ── Workspaces and channels ─────────────────────────────────────────────────

/** Not in any workspace yet: start one, or join with a link. Small, for the sidebar. */
export function NoWorkspacesState ({ onStart, onJoin }: { onStart: () => void; onJoin: () => void }) {
  const { t } = useTranslation()
  return <EmptyState compact headingComponent="h3" art={<AppsArt scale={0.55} />} title={t('msg_ws_none_title')} body={t('msg_ws_none_body')}
    action={{ label: t('msg_ws_start'), onClick: onStart }}
    extra={<Button size="small" onClick={onJoin} sx={{ borderRadius: 999, px: 1.5, color: 'text.secondary' }}>{t('msg_ws_join_link')}</Button>} />
}

/** Asked to join a workspace with a link: waiting for its maker to let this device in. */
export function WorkspaceWaitingState ({ workspace, name, approval, you, them, onCheck }: { workspace: string; name: string; approval?: boolean; you?: ReactNode; them?: ReactNode; onCheck?: () => void }) {
  const { t } = useTranslation()
  return <EmptyState art={<HandshakeArt mode="person" you={you} them={them} />} title={t('msg_ws_waiting_title', { workspace })} body={t(approval ? 'msg_ws_waiting_body_approval' : 'msg_ws_waiting_body', { name })}
    action={onCheck ? { label: t('msg_check_now'), onClick: onCheck } : undefined} />
}

/** Asked to join an open channel: someone in it adds this device. */
export function ChannelJoiningState ({ name, compact, onCheck }: { name: string; compact?: boolean; onCheck?: () => void }) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<SecuringArt scale={compact ? 0.7 : 1} />} title={t('msg_ch_joining_title', { name })} body={t('msg_ch_joining_body')}
    action={onCheck ? { label: t('msg_check_now'), onClick: onCheck } : undefined} />
}

/** An admin took this profile out of a channel. */
export function RemovedState ({ name, onBrowse }: { name: string; onBrowse?: () => void }) {
  const { t } = useTranslation()
  return <EmptyState art={<HandshakeArt mode="ended" />} title={t('msg_ch_removed_title', { name })} body={t('msg_ch_removed_body')}
    action={onBrowse ? { label: t('msg_ch_browse'), onClick: onBrowse } : undefined} />
}

/** A channel with nothing in it yet: its topic, and Invite people. Someone who joined later isn't told it's the start: it may not be. */
export function ChannelStartState ({ name, topic, compact, onInvite, joinedLate }: { name: string; topic?: string; compact?: boolean; onInvite?: () => void; joinedLate?: boolean }) {
  const { t } = useTranslation()
  return <EmptyState compact={compact} art={<HelloArt scale={compact ? 0.7 : 1} />} title={t(joinedLate ? 'msg_ch_joined_title' : 'msg_ch_start_title', { name })} body={topic ? <bdi>{topic}</bdi> : t('msg_ch_start_body')}
    action={onInvite ? { label: t('msg_invite_people'), onClick: onInvite } : undefined}
    extra={joinedLate ? <LateJoinNote /> : undefined} />
}

/** In a channel someone else started: why its earlier messages aren't here. */
export function LateJoinNote () {
  const { t } = useTranslation()
  return <Stack direction="row" alignItems="flex-start" justifyContent="center" gap={0.75} sx={{ px: 2, py: 1.5, color: 'text.secondary', maxWidth: 440, mx: 'auto' }}>
    <LockClosedOutlineIcon aria-hidden sx={{ fontSize: 14, mt: 0.25, flexShrink: 0 }} />
    <Typography variant="caption" sx={{ textWrap: 'pretty' }}>{t('msg_ch_late_join')}</Typography>
  </Stack>
}

/** In place of the composer in an archived channel (admins can bring it back). */
export function ArchivedBanner ({ onUnarchive }: { onUnarchive?: () => void }) {
  const { t } = useTranslation()
  return <Stack direction="row" alignItems="center" gap={1.5} role="status" sx={{ px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Box aria-hidden sx={{ width: 36, height: 36, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary }}><ArchiveOutlineIcon sx={{ fontSize: 18 }} /></Box>
    <Typography variant="body2" sx={{ flex: 1, minWidth: 0, textWrap: 'pretty' }}>{t('msg_ch_archived_banner')}</Typography>
    {onUnarchive && <Button size="small" onClick={onUnarchive} sx={{ borderRadius: 999, px: 1.5, flexShrink: 0, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }}>{t('msg_ch_unarchive')}</Button>}
  </Stack>
}

/** The Threads view with nothing followed yet. */
export function ThreadsEmptyState () {
  const { t } = useTranslation()
  return <EmptyState art={<MessagesArt />} title={t('msg_threads_empty_title')} body={t('msg_threads_empty_body')} />
}
