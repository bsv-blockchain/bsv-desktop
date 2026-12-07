/**
 * "Recent requests": what apps asked this wallet for and how each was answered (requestLog.ts),
 * newest first, with All / Approved / Denied and Clear log. On an app's page it shows that app
 * only (`origin`); on All app permissions every app, with the app on each row.
 *
 * A plain list (<ul>/<li>): each row reads as one sentence, e.g.
 *   "Spend 500 sats" / "peck.shop · Approved once · 2 hr. ago"
 * The filter is a group of toggle buttons (aria-pressed); a polite status line says how many
 * rows a filter shows. Clearing asks first.
 */
import { useCallback, useEffect, useId, useMemo, useState, type ElementType } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { Trans, useTranslation } from 'react-i18next'

import AmountDisplay from '../AmountDisplay'
import AppTile from '../AppTile'
import BottomSheet from '../BottomSheet'
import { toast } from '../../utils/toast'
import {
  LOG_FILTERS, REQUEST_LOG_CHANGED_EVENT, countByFilter, filterRequestLog, kindLabelKey, outcomeGroup, outcomeLabelKey, relativeTime,
  type LogFilter, type RequestLogEntry,
} from './requestLog'
import { clearRequestsNow, listRequestsNow } from './requestLogStore'

/** The open wallet's request log (one app's when `origin` is given), kept current. */
export function useRequestLog (origin?: string): RequestLogEntry[] {
  const read = useCallback(() => listRequestsNow(origin), [origin])
  const [entries, setEntries] = useState<RequestLogEntry[]>(read)
  useEffect(() => {
    setEntries(read())
    const sync = () => setEntries(read())
    window.addEventListener(REQUEST_LOG_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(REQUEST_LOG_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [read])
  return entries
}

/** "Now", moved on once a minute so "2 min ago" stays true while the page is open. */
function useNow (): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export interface RecentRequestsProps {
  /** only this app's requests (matched by host) */
  origin?: string
  /** rows shown before "Show all" */
  limit?: number
  /** the app's name, for the rows and the clear question */
  nameOf?: (origin: string) => string
  /** the app's icon, for the rows of the all-apps list */
  iconOf?: (origin: string) => string | undefined
  /** the heading level that fits where this sits in the page outline */
  headingComponent?: ElementType
  /** heading typography variant, to match neighbouring sections */
  headingVariant?: 'h2' | 'h3' | 'h4' | 'h5'
}

export default function RecentRequests ({ origin, limit = 10, nameOf, iconOf, headingComponent = 'h2', headingVariant = 'h4' }: RecentRequestsProps) {
  const { t, i18n } = useTranslation()
  const baseId = useId()
  const entries = useRequestLog(origin)
  const now = useNow()
  const [filter, setFilter] = useState<LogFilter>('all')
  const [expanded, setExpanded] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [announcement, setAnnouncement] = useState('')

  const counts = useMemo(() => countByFilter(entries), [entries])
  const filtered = useMemo(() => filterRequestLog(entries, filter), [entries, filter])
  const shown = expanded ? filtered : filtered.slice(0, limit)
  const showApp = !origin
  const name = (o: string) => nameOf?.(o) || o

  const choose = (next: LogFilter) => {
    setFilter(next)
    setExpanded(false)
    setAnnouncement(t('reqlog_results', { count: filterRequestLog(entries, next).length }))
  }

  const clear = () => {
    clearRequestsNow(origin)
    setConfirming(false)
    setFilter('all')
    setExpanded(false)
    toast.success(t('reqlog_cleared'))
  }

  const filterLabel = (id: LogFilter) => ({ all: t('reqlog_filter_all'), approved: t('reqlog_filter_approved'), denied: t('reqlog_filter_denied') })[id]

  const fullDate = (at: number) => {
    try { return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(at) } catch { return new Date(at).toLocaleString() }
  }

  const what = (entry: RequestLogEntry) => {
    const key = kindLabelKey(entry)
    if (key === 'reqlog_kind_spend_amount') {
      return <Trans i18nKey={key} components={{ amount: <AmountDisplay>{entry.sats ?? 0}</AmountDisplay> }} />
    }
    if (entry.kind === 'group' && typeof entry.sats === 'number') {
      return <Trans i18nKey="reqlog_kind_group_limit" components={{ amount: <AmountDisplay>{entry.sats}</AmountDisplay> }} />
    }
    return t(key)
  }

  const headingId = `${baseId}-heading`
  const chipSx = (on: boolean) => ({
    borderRadius: 999, px: 1.5, minHeight: 32, textTransform: 'none', fontWeight: on ? 600 : 500,
    color: 'text.primary',
    bgcolor: (theme: any) => (on ? theme.tokens.fillSecondary : 'transparent'),
    border: '1px solid', borderColor: (theme: any) => (on ? 'transparent' : theme.tokens.hairline),
    '&:hover': { bgcolor: (theme: any) => theme.tokens.fillTertiary },
  })

  return (
    <Box component="section" aria-labelledby={headingId}>
      <Stack direction="row" alignItems="baseline" flexWrap="wrap" columnGap={2} rowGap={1} sx={{ mb: 1 }}>
        <Typography id={headingId} component={headingComponent} variant={headingVariant} color="textPrimary" sx={{ mr: 'auto' }}>
          {t('reqlog_title')}
        </Typography>
        {entries.length > 0 && (
          <Button size="small" color="error" onClick={() => setConfirming(true)} sx={{ borderRadius: 999, px: 1.5, textTransform: 'none' }}>
            {t('reqlog_clear')}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, maxWidth: '68ch' }}>
        {origin ? t('reqlog_intro_app') : t('reqlog_intro')}
      </Typography>

      {entries.length > 0 && (
        <Stack direction="row" flexWrap="wrap" gap={1} role="group" aria-label={t('reqlog_filters')} sx={{ mb: 1.5 }}>
          {LOG_FILTERS.map(id => (
            <Button key={id} size="small" aria-pressed={filter === id} onClick={() => choose(id)} sx={chipSx(filter === id)}>
              {filterLabel(id)}
              <Box component="span" aria-hidden="true" sx={{ ml: 0.75, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{counts[id]}</Box>
              <Box component="span" sx={visuallyHidden}>{` (${counts[id]})`}</Box>
            </Button>
          ))}
        </Stack>
      )}
      <Box role="status" sx={visuallyHidden}>{announcement}</Box>

      <Box sx={{ bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden' }}>
        {entries.length === 0 ? (
          <Box sx={{ px: 3, py: 3, textAlign: 'center' }}>
            <Typography variant="subtitle2">{t('reqlog_empty_title')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{t('reqlog_empty_body')}</Typography>
          </Box>
        ) : filtered.length === 0 ? (
          <Box sx={{ px: 3, py: 3, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">{t('reqlog_filter_empty')}</Typography>
            <Button size="small" onClick={() => choose('all')} sx={{ mt: 1, borderRadius: 999, px: 1.5, textTransform: 'none' }}>{t('reqlog_show_everything')}</Button>
          </Box>
        ) : (
          <Box component="ul" aria-labelledby={headingId} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {shown.map((entry, i) => {
              const group = outcomeGroup(entry.outcome)
              const app = name(entry.origin)
              return (
                <Box component="li" key={entry.id} sx={{
                  display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.25, minHeight: 56,
                  borderTop: i > 0 ? (theme: any) => `1px solid ${theme.tokens.hairline}` : undefined,
                }}>
                  {showApp && <AppTile name={app} icon={iconOf?.(entry.origin)} domain={entry.origin} size={32} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" component="p" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                      {what(entry)}
                      {entry.detail && <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}>{` · ${entry.detail}`}</Box>}
                    </Typography>
                    {entry.description && (
                      <Typography variant="caption" component="p" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                        {entry.description}
                      </Typography>
                    )}
                    <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 0.25, overflowWrap: 'anywhere' }}>
                      {showApp && <>{app} · </>}
                      <Box component="span" sx={{
                        fontWeight: 600,
                        color: (theme: any) => (group === 'denied' ? theme.tokens.error : group === 'approved' ? 'text.primary' : 'text.secondary'),
                      }}>
                        {t(outcomeLabelKey(entry))}
                      </Box>
                      {entry.renewal && <> · {t('reqlog_renewal')}</>}
                      {' · '}
                      <time dateTime={new Date(entry.at).toISOString()} title={fullDate(entry.at)}>{relativeTime(entry.at, now, i18n.language)}</time>
                    </Typography>
                  </Box>
                </Box>
              )
            })}
          </Box>
        )}
      </Box>

      {filtered.length > limit && (
        <Box sx={{ mt: 1 }}>
          <Button size="small" onClick={() => setExpanded(x => !x)} aria-expanded={expanded} sx={{ borderRadius: 999, px: 1.5, textTransform: 'none' }}>
            {expanded ? t('reqlog_show_less') : t('reqlog_show_all', { count: filtered.length })}
          </Button>
        </Box>
      )}

      <BottomSheet
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t('reqlog_clear_title')}
        description={origin ? t('reqlog_clear_body_app', { app: name(origin) }) : t('reqlog_clear_body')}
        width="xs"
        actions={<>
          <Button onClick={() => setConfirming(false)} sx={{ borderRadius: 999, px: 2 }}>{t('reqlog_cancel')}</Button>
          <Button variant="contained" color="error" disableElevation onClick={clear} sx={{ borderRadius: 999, px: 2, fontWeight: 600 }}>{t('reqlog_clear_confirm')}</Button>
        </>}
      />
    </Box>
  )
}
