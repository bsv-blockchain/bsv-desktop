/**
 * What you share with someone (spaces.ts `sharedSpaces`), as Slack lists it on a profile: the
 * workspaces you're both in, each with its picture and name, and under it the channels in it you're
 * both in. Each opens in Messages. Read only from chats you're in, so it never says anything about a
 * workspace or channel you aren't in, and shows nothing when you share none.
 *
 * - `InCommon`: the list, in the person card (`compact`: at most COMPACT workspaces and channels
 *   each, then "N more") and on a contact's sheet (all of them).
 * - `InCommonLine`: one line: the hover tooltip ("In Agent Lab and Team Work"), and where you decide
 *   about someone new, a chat request or the "Not in your contacts" bar ("You're both in Agent Lab").
 */
import { useMemo } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, ButtonBase, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { LockClosedOutlineIcon } from '../../../components/icons'
import { useMessages } from '../../../services/messaging/messagingStore'
import { sharedSpaces, type SharedSpace } from '../../../services/messaging/spaces'
import { HashIcon } from './messageIcons'
import { WorkspaceBadge } from './Rail'

/** In the person card: this many workspaces, and this many channels under each, before "N more". */
const COMPACT = 3

/** The workspaces and channels you share with `person` (none for yourself, or before Messages is ready). */
export function useInCommon (person: string): SharedSpace[] {
  const { snapshot } = useMessages()
  const me = snapshot.me?.w ?? ''
  return useMemo(() => (me ? sharedSpaces(snapshot.chats, person, me) : []), [snapshot.chats, person, me])
}

/** "A, B and 2 more", in the app's language. */
export function listOf (names: string[], max: number, more: (count: number) => string, language: string): string {
  const shown = names.length > max ? [...names.slice(0, max), more(names.length - max)] : names
  // Intl.ListFormat is in Chromium; the lib this builds against doesn't declare it yet.
  const ListFormat = (Intl as unknown as { ListFormat?: new (lang: string, o: object) => { format: (list: string[]) => string } }).ListFormat
  try { return ListFormat ? new ListFormat(language, { style: 'long', type: 'conjunction' }).format(shown) : shown.join(', ') } catch { return shown.join(', ') }
}

export function InCommonLine ({ person, both = false, sx }: { person: string; both?: boolean; sx?: object }) {
  const { t, i18n } = useTranslation()
  const shared = useInCommon(person)
  if (!shared.length) return null
  return <Typography variant="caption" component="p" sx={sx ?? { mt: 0.75, opacity: 0.85 }}>
    {t(both ? 'msg_both_in' : 'msg_in_workspaces', { list: listOf(shared.map(s => s.ws.name), 2, count => t('msg_in_common_more', { count }), i18n.language) })}
  </Typography>
}

const link = {
  borderRadius: 1.5, px: 0.75, py: 0.25, minWidth: 0, justifyContent: 'flex-start',
  '&:hover': { bgcolor: (theme: any) => theme.tokens.fillTertiary },
  '&.Mui-focusVisible': { outline: (theme: any) => `2px solid ${theme.tokens.focusRing}` },
}

export function InCommon ({ person, compact = false, onNavigate, sx }: { person: string; compact?: boolean; onNavigate?: () => void; sx?: object }) {
  const { t } = useTranslation()
  const history = useHistory()
  const shared = useInCommon(person)
  if (!shared.length) return null
  const go = (path: string) => { onNavigate?.(); history.push(path) }
  const spaces = compact ? shared.slice(0, COMPACT) : shared
  const moreSpaces = shared.length - spaces.length
  return <Box component="section" aria-labelledby={`in-common-${person.slice(0, 12)}`} sx={sx}>
    <Typography id={`in-common-${person.slice(0, 12)}`} variant="overline" color="text.secondary" component="h3" sx={{ display: 'block', lineHeight: 1.6, mb: 0.5 }}>{t('msg_in_common')}</Typography>
    <Box component="ul" sx={{ m: 0, p: 0, display: 'grid', gap: compact ? 0.75 : 1.25 }}>
      {spaces.map(s => {
        const channels = compact ? s.channels.slice(0, COMPACT) : s.channels
        const moreChannels = s.channels.length - channels.length
        return <Box component="li" key={s.ws.id} sx={{ listStyle: 'none', minWidth: 0 }}>
          <ButtonBase onClick={() => go(`/dashboard/messages?ws=${encodeURIComponent(s.ws.id)}`)} sx={{ ...link, gap: 1, ml: -0.75, maxWidth: '100%' }}>
            <WorkspaceBadge id={s.ws.id} name={s.ws.name} icon={s.ws.icon} size={compact ? 20 : 28} />
            <Typography variant="body2" fontWeight={600} noWrap><bdi>{s.ws.name}</bdi></Typography>
          </ButtonBase>
          {channels.length > 0 && <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.25, pl: compact ? 3 : 4 }}>
            {channels.map(c => <ButtonBase key={c.id} onClick={() => go(`/dashboard/messages?chat=${encodeURIComponent(c.id)}`)} sx={{ ...link, gap: 0.25, color: 'text.secondary', '&:hover': { ...link['&:hover'], color: 'text.primary' } }}>
              {c.private ? <LockClosedOutlineIcon aria-hidden sx={{ fontSize: 12 }} /> : <HashIcon aria-hidden sx={{ fontSize: 12 }} />}
              <Typography variant="caption" fontWeight={500} noWrap sx={{ maxWidth: 160 }}><Box component="span" sx={visuallyHiddenSx}>{c.private ? t('msg_in_common_private') : '#'}</Box><bdi>{c.name}</bdi></Typography>
            </ButtonBase>)}
            {moreChannels > 0 && <Typography variant="caption" color="text.secondary" sx={{ px: 0.75 }}>{t('msg_in_common_more', { count: moreChannels })}</Typography>}
          </Box>}
        </Box>
      })}
    </Box>
    {moreSpaces > 0 && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>{t('msg_in_common_more', { count: moreSpaces })}</Typography>}
  </Box>
}

const visuallyHiddenSx = { border: 0, clip: 'rect(0 0 0 0)', height: '1px', margin: '-1px', overflow: 'hidden', padding: 0, position: 'absolute', whiteSpace: 'nowrap', width: '1px' } as const
