/**
 * Agents: programs that chat for someone (the CLI, a bot), known by a device that says
 * `kind: 'agent'`. They wear a small sparkles badge on their face, an "Agent" tag beside their
 * name (read out as "Name, agent"), and their one-to-one chats get their own section in the DMs.
 * With no agents about, none of this shows.
 */
import { useCallback } from 'react'
import { Box } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import type { Messenger } from '../../../services/messaging/messenger'
import { useMessages, useMessagesSelector } from '../../../services/messaging/messagingStore'
import { SparklesIcon } from './messageIcons'
import { hasAgentDevice } from './messagesModel'

/** Whether a person is an agent (never you: your own agent devices are yours). */
export const isAgent = (messenger: Messenger | null | undefined, person: string, me?: string): boolean =>
  !!messenger && !!person && person !== me && hasAgentDevice(messenger.devicesOf(person))

/** `isAgent` for lists, following new devices as they're seen. */
export function useIsAgent (): (person: string) => boolean {
  const { messenger, snapshot } = useMessages()
  const me = snapshot.me?.w
  return useCallback((person: string) => isAgent(messenger, person, me), [messenger, me, snapshot.rev]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** One person: whether they're an agent (re-renders only when that changes). */
export const useAgent = (person: string): boolean => useMessagesSelector((s, m) => isAgent(m, person, s.me?.w))

/** The badge at an agent's face's bottom right: sparkles on the surface colour, with a ring. */
export function AgentBadge ({ size }: { size: number }) {
  const d = size >= 28 ? 14 : size >= 20 ? 11 : 9
  return <Box aria-hidden sx={{ position: 'absolute', right: -2, bottom: -2, width: d, height: d, borderRadius: '50%', display: 'grid', placeItems: 'center',
    bgcolor: 'background.paper', color: 'text.primary', boxShadow: theme => `0 0 0 1px ${theme.tokens.separator}` }}>
    <SparklesIcon sx={{ fontSize: Math.round(d * 0.7) }} />
  </Box>
}

/** "Agent" beside a name; screen readers hear "Name, agent". */
export function AgentTag () {
  const { t } = useTranslation()
  return <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, px: 0.625, height: 16, borderRadius: 999, fontSize: 10, fontWeight: 700, lineHeight: 1, letterSpacing: '0.02em',
    color: 'text.secondary', bgcolor: theme => theme.tokens.fillSecondary, verticalAlign: 'middle' }}>
    <Box component="span" aria-hidden>{t('msg_agent')}</Box>
    <Box component="span" sx={visuallyHidden}>{t('msg_agent_suffix')}</Box>
  </Box>
}
