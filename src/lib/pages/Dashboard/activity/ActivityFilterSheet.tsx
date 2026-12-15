/**
 * Activity's Filters: a sheet from the right (as Linear's and Raycast's filter panels), so the
 * list stays in view and updates as choices are made. The tabs above the list stay the quick
 * way in (All, Received, Sent, Pending); this adds what they can't say:
 *
 *   When     any time, today, the last 7 or 30 days, or a range of days (native date fields)
 *   Status   confirmed, waiting to confirm, failed
 *   Type     address payments, identity payments, wallet top-ups, app actions, other
 *   Apps     which app made it (only apps seen in what is loaded)
 *   Tags     what apps labelled it ("advent calendar card")
 *   Amount   at least / at most, in satoshis, either way
 *
 * Within a group any choice matches; across groups all must. Each choice shows how many loaded
 * actions have it. When reads the time the wallet gives each action (activity/useActionTimes.ts,
 * BRC-114), by local calendar day. Older actions can have none: they show only with "Any time",
 * and the sheet says so when a date leaves some out. The choices are kept on this computer, per
 * wallet and network, until Clear (Activity.tsx).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Box, Button, Drawer, IconButton, InputAdornment, Stack, TextField, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'

import AppTile from '../../../components/AppTile'
import { CheckmarkIcon, CloseIcon } from '../../../components/icons'
import type { RecentApp } from '../Apps/getApps'
import { ACTIVITY_KINDS, ACTIVITY_STATES, ACTIVITY_WHEN, NO_ADVANCED_FILTER, advancedCount, dateRangeBad, dayOfDate, toggleAdvanced, type ActivityKind, type ActivityState, type ActivityWhen, type AdvancedFilter, type FilterOptions } from './activityModel'

export const STATE_LABEL_KEYS: Record<ActivityState, string> = { confirmed: 'activity_filters_status_confirmed', pending: 'activity_filters_status_pending', failed: 'activity_filters_status_failed' }
export const KIND_LABEL_KEYS: Record<ActivityKind, string> = { address: 'activity_filters_type_address', identity: 'activity_filters_type_identity', funding: 'activity_filters_type_funding', app: 'activity_filters_type_app', other: 'activity_filters_type_other' }

export const WHEN_LABEL_KEYS: Record<ActivityWhen, string> = { any: 'datetrust_when_any', today: 'actx_today', '7d': 'datetrust_when_7d', '30d': 'datetrust_when_30d', custom: 'datetrust_when_custom' }

/** "12 Mar 2026" for "2026-03-12", in the app's language (the day as written, whatever the time zone). */
export function formatFilterDate(date: string, locale: string | undefined): string {
  const day = dayOfDate(date)
  if (day === null) return date
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
  try { return new Intl.DateTimeFormat(locale, options).format(new Date(day * 86_400_000)) } catch { return new Intl.DateTimeFormat(undefined, options).format(new Date(day * 86_400_000)) }
}

/** The When filter in words, for its chip above the list ("Last 7 days", "12 Mar 2026 – 20 Mar 2026"), or '' when off. */
export function whenChipLabel(filter: Pick<AdvancedFilter, 'when' | 'from' | 'to'>, t: (key: string, options?: Record<string, unknown>) => string, locale: string | undefined): string {
  if (filter.when !== 'custom') return filter.when === 'any' ? '' : t(WHEN_LABEL_KEYS[filter.when])
  const from = dayOfDate(filter.from) !== null ? formatFilterDate(filter.from!, locale) : '', to = dayOfDate(filter.to) !== null ? formatFilterDate(filter.to!, locale) : ''
  if (from && to) return t('datetrust_when_chip_range', { from, to })
  if (from) return t('datetrust_when_chip_from', { date: from })
  if (to) return t('datetrust_when_chip_until', { date: to })
  return ''
}

/** "Advent calendar card" for "advent calendar card": tags read as names. */
export const tagName = (tag: string) => tag.charAt(0).toUpperCase() + tag.slice(1)

/**
 * A choice that toggles: a pill, filled when on (with a check, so it isn't colour alone). As a
 * `radio` (one of a group, When) it says checked instead of pressed, and only the checked one is
 * a Tab stop (the group's arrow keys move between them).
 */
function Choice({ on, label, count, icon, onClick, radio = false }: { on: boolean; label: string; count?: number; icon?: ReactNode; onClick: () => void; radio?: boolean }) {
  return <Box component="button" type="button" {...(radio ? { role: 'radio', 'aria-checked': on, tabIndex: on ? 0 : -1 } : { 'aria-pressed': on })} onClick={onClick}
    sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, minHeight: 32, px: 1.5, borderRadius: 999, border: 0, font: 'inherit', typography: 'body2', fontWeight: on ? 600 : 500, cursor: 'pointer', maxWidth: '100%',
      color: on ? 'background.paper' : 'text.primary', bgcolor: theme => on ? theme.palette.text.primary : theme.tokens.fillTertiary,
      transition: 'background-color 120ms ease, color 120ms ease',
      '&:hover': { bgcolor: theme => on ? alpha(theme.palette.text.primary, 0.88) : theme.tokens.fillSecondary },
      '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
    {on ? <CheckmarkIcon aria-hidden="true" sx={{ fontSize: 15, ml: -0.25 }} /> : icon}
    <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
    {count !== undefined && <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', opacity: 0.7, fontWeight: 500 }}>{count}</Box>}
  </Box>
}

function Group({ title, hint, children, radio = false, after }: { title: string; hint?: string; children: ReactNode; radio?: boolean; after?: ReactNode }) {
  const id = useId()
  // One of the group (When): arrow keys move to the next or previous choice and pick it, as radio buttons do.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!radio) return
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
    const at = radios.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    event.preventDefault()
    const next = radios[(at + step + radios.length) % radios.length]
    next.focus()
    next.click()
  }
  return <Box component="section" aria-labelledby={id} sx={{ mb: 3.5 }}>
    <Typography id={id} component="h3" variant="overline" sx={{ display: 'block', color: 'text.secondary', fontWeight: 600, letterSpacing: '0.06em', lineHeight: 1.5, mb: hint ? 0.25 : 1.25 }}>{title}</Typography>
    {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>{hint}</Typography>}
    <Box role={radio ? 'radiogroup' : 'group'} aria-labelledby={id} onKeyDown={onKeyDown} sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>{children}</Box>
    {after}
  </Box>
}

/** A whole number of satoshis, or null for empty; anything else is left for the field to show. */
const parseSats = (text: string): number | null | undefined => {
  const digits = text.replace(/[\s,._']/g, '')
  if (!digits) return null
  return /^\d+$/.test(digits) ? Number(digits) : undefined
}

export function ActivityFilterSheet({ open, onClose, value, onChange, options, apps, resultCount, loadedCount, moreToLoad, whenCounts, undatedLeftOut = false }: {
  open: boolean
  onClose: () => void
  value: AdvancedFilter
  onChange: (next: AdvancedFilter) => void
  options: FilterOptions
  /** connected apps, for their icons and names */
  apps: RecentApp[]
  resultCount: number
  loadedCount: number
  moreToLoad: boolean
  /** how many loaded actions each When choice keeps (with the other filters) */
  whenCounts?: Partial<Record<ActivityWhen, number>>
  /** a date is chosen and some loaded actions have no time, so they are left out */
  undatedLeftOut?: boolean
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const fromId = useId(), toId = useId(), rangeErrorId = useId()
  const fromField = useRef<HTMLInputElement>(null)
  const datesBad = dateRangeBad(value)
  const pickWhen = (when: ActivityWhen) => {
    onChange({ ...value, when })
    // Custom range: straight on to its first date field.
    if (when === 'custom' && value.when !== 'custom') requestAnimationFrame(() => fromField.current?.focus())
  }
  // The amount fields keep what is typed; the filter takes it once it is a whole number.
  const [minText, setMinText] = useState(value.min === null ? '' : String(value.min))
  const [maxText, setMaxText] = useState(value.max === null ? '' : String(value.max))
  useEffect(() => { if (parseSats(minText) !== value.min) setMinText(value.min === null ? '' : String(value.min)) }, [value.min]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (parseSats(maxText) !== value.max) setMaxText(value.max === null ? '' : String(value.max)) }, [value.max]) // eslint-disable-line react-hooks/exhaustive-deps
  const minBad = parseSats(minText) === undefined, maxBad = parseSats(maxText) === undefined
  const rangeBad = !minBad && !maxBad && value.min !== null && value.max !== null && value.min > value.max
  const amount = (text: string, bound: 'min' | 'max', set: (text: string) => void) => {
    set(text)
    const parsed = parseSats(text)
    if (parsed !== undefined) onChange({ ...value, [bound]: parsed })
  }
  const appInfo = (domain: string) => apps.find(app => app.domain.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '') === domain)
  const on = advancedCount(value)

  return <Drawer anchor="right" open={open} onClose={onClose}
    PaperProps={{ role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, sx: {
      width: 380, maxWidth: 'calc(100vw - 16px)', m: 1, height: 'calc(100% - 16px - var(--announcement-height, 0px))' /* clear of the announcement bar */, borderRadius: 4, display: 'flex', flexDirection: 'column', overflow: 'hidden',
      backgroundImage: theme => `linear-gradient(180deg, ${theme.tokens.sheetTop} 0%, ${theme.tokens.sheetBase} 100%)`,
      boxShadow: theme => `${theme.palette.mode === 'dark' ? 'inset 0 1px 0 rgba(255, 255, 255, 0.07), ' : ''}-12px 0 40px rgba(0,0,0,0.22)`,
    } }}>
    <Stack direction="row" alignItems="center" sx={{ pl: 3, pr: 1.5, pt: 2, pb: 1.5 }}>
      <Typography id={titleId} component="h2" variant="h5" sx={{ flex: 1 }}>{t('activity_filters_title')}</Typography>
      <IconButton onClick={onClose} aria-label={t('sheet_close')}><CloseIcon /></IconButton>
    </Stack>

    <Box sx={{ flex: 1, overflowY: 'auto', px: 3, pt: 1 }}>
      <Group title={t('datetrust_when')} radio after={<>
        {value.when === 'custom' && <Stack direction="row" gap={1} sx={{ width: '100%', mt: 1.5 }}>
          <TextField id={fromId} size="small" type="date" label={t('datetrust_when_from')} value={value.from ?? ''} onChange={event => onChange({ ...value, from: event.target.value || null })} error={datesBad}
            inputRef={fromField} InputLabelProps={{ shrink: true }} inputProps={{ max: value.to ?? undefined, 'aria-describedby': datesBad ? rangeErrorId : undefined, 'aria-invalid': datesBad || undefined }} sx={{ flex: 1 }} />
          <TextField id={toId} size="small" type="date" label={t('datetrust_when_to')} value={value.to ?? ''} onChange={event => onChange({ ...value, to: event.target.value || null })} error={datesBad}
            InputLabelProps={{ shrink: true }} inputProps={{ min: value.from ?? undefined, 'aria-describedby': datesBad ? rangeErrorId : undefined, 'aria-invalid': datesBad || undefined }} sx={{ flex: 1 }} />
        </Stack>}
        {value.when === 'custom' && datesBad && <Typography id={rangeErrorId} role="alert" variant="caption" sx={{ display: 'block', color: theme => theme.tokens.error, mt: 0.5 }}>{t('datetrust_when_range_error')}</Typography>}
        {undatedLeftOut && <Typography role="status" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, textWrap: 'pretty' }}>{t('datetrust_when_undated')}</Typography>}
      </>}>
        {ACTIVITY_WHEN.map(when => <Choice key={when} radio on={value.when === when} label={t(WHEN_LABEL_KEYS[when])} count={when === 'custom' && value.when !== 'custom' ? undefined : whenCounts?.[when]} onClick={() => pickWhen(when)} />)}
      </Group>
      <Group title={t('activity_filters_status')}>
        {ACTIVITY_STATES.filter(state => options.states[state] > 0 || value.states.includes(state)).map(state => <Choice key={state} on={value.states.includes(state)} label={t(STATE_LABEL_KEYS[state])} count={options.states[state]} onClick={() => onChange(toggleAdvanced(value, 'states', state))} />)}
      </Group>
      <Group title={t('activity_filters_type')}>
        {ACTIVITY_KINDS.filter(kind => options.kinds[kind] > 0 || value.kinds.includes(kind)).map(kind => <Choice key={kind} on={value.kinds.includes(kind)} label={t(KIND_LABEL_KEYS[kind])} count={options.kinds[kind]} onClick={() => onChange(toggleAdvanced(value, 'kinds', kind))} />)}
      </Group>
      {(options.apps.length > 0 || value.apps.length > 0) && <Group title={t('activity_filters_apps')}>
        {[...options.apps, ...value.apps.filter(app => !options.apps.some(option => option.value === app)).map(app => ({ value: app, count: 0 }))].map(({ value: domain, count }) => {
          const app = appInfo(domain)
          return <Choice key={domain} on={value.apps.includes(domain)} label={app?.name || domain} count={count} icon={<Box sx={{ ml: -0.75, display: 'flex' }}><AppTile name={app?.name || domain} icon={app?.iconImageUrl} size={20} /></Box>} onClick={() => onChange(toggleAdvanced(value, 'apps', domain))} />
        })}
      </Group>}
      {(options.tags.length > 0 || value.tags.length > 0) && <Group title={t('activity_filters_tags')} hint={t('activity_filters_tags_hint')}>
        {[...options.tags, ...value.tags.filter(tag => !options.tags.some(option => option.value === tag)).map(tag => ({ value: tag, count: 0 }))].map(({ value: tag, count }) =>
          <Choice key={tag} on={value.tags.includes(tag)} label={tagName(tag)} count={count} onClick={() => onChange(toggleAdvanced(value, 'tags', tag))} />)}
      </Group>}
      <Group title={t('activity_filters_amount')} hint={t('activity_filters_amount_hint')}>
        <Stack direction="row" gap={1} sx={{ width: '100%' }}>
          {([['min', minText, setMinText, minBad, 'activity_filters_amount_min'], ['max', maxText, setMaxText, maxBad, 'activity_filters_amount_max']] as const).map(([bound, text, set, bad, label]) =>
            <TextField key={bound} size="small" hiddenLabel placeholder={t(label)} value={text} onChange={event => amount(event.target.value, bound, set)} error={bad || rangeBad}
              inputProps={{ inputMode: 'numeric', autoComplete: 'off', 'aria-label': t(label) }}
              InputProps={{ endAdornment: <InputAdornment position="end"><Typography variant="caption" color="text.secondary">{t('activity_filters_amount_unit')}</Typography></InputAdornment> }}
              sx={{ flex: 1 }} />)}
        </Stack>
        {(minBad || maxBad || rangeBad) && <Typography role="alert" variant="caption" sx={{ width: '100%', color: theme => theme.tokens.error, mt: 0.25 }}>{t(rangeBad ? 'activity_filters_amount_range_error' : 'activity_filters_amount_error')}</Typography>}
      </Group>
      {moreToLoad && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 3, textWrap: 'pretty' }}>{t('activity_filters_loaded_note', { count: loadedCount })}</Typography>}
    </Box>

    {/* Clear is quiet (and only there when something is on); showing the results is the way out. */}
    <Stack direction="row" alignItems="center" gap={1} sx={{ px: 3, pt: 2, pb: 3 }}>
      {(on > 0 || value.when !== 'any') && <Button size="large" onClick={() => { onChange(NO_ADVANCED_FILTER); setMinText(''); setMaxText('') }} sx={{ color: 'text.secondary', px: 2 }}>{t('activity_filters_clear')}</Button>}
      <Button size="large" variant="contained" onClick={onClose} sx={{ flex: 1, whiteSpace: 'nowrap' }}>{t('activity_filters_show', { count: resultCount })}</Button>
    </Stack>
  </Drawer>
}
