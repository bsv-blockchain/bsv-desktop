/**
 * What a chat shows in place of its messages while there are none to show: waiting for the other
 * person, waiting for one of your own devices, being set up, nothing said yet, and a chat that
 * has ended. Each is an empty state like the app's others (a picture, a short title, a line of
 * explanation, the one thing to do), centred in the pane. A request is the same layout with
 * Accept and Decline (RequestState, in Thread.tsx). Never a raw key: callers pass names.
 */
import type { ReactNode } from 'react'
import { Box } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { HandshakeArt } from '../../../components/art/HandshakeArt'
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
