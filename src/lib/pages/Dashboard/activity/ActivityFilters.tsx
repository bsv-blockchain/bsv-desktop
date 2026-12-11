/**
 * All / Received / Sent / Pending as pill tabs, the same pattern as Apps' Connected / Discover:
 * one view of the list at a time, each with how many loaded actions it shows. Something waiting
 * to confirm turns Pending's count into an orange badge. Arrow keys move between the tabs.
 */
import { Box, Tab, Tabs } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { pillTabs, tabCount } from '../../../components/pillTabs'
import { ACTIVITY_FILTERS, type ActivityCounts, type ActivityFilter } from './activityModel'

const LABEL_KEYS: Record<ActivityFilter, string> = {
  all: 'activity_v2_filter_all',
  received: 'activity_v2_filter_received',
  sent: 'activity_v2_filter_sent',
  pending: 'activity_v2_filter_pending',
}

/** The list the tabs control (Activity.tsx gives its container this id). */
export const ACTIVITY_PANEL_ID = 'activity-list'
export const activityTabId = (filter: ActivityFilter) => `activity-tab-${filter}`

export function ActivityFilters({ value, onChange, counts, showCounts }: { value: ActivityFilter; onChange: (next: ActivityFilter) => void; counts: ActivityCounts; showCounts: boolean }) {
  const { t } = useTranslation()
  return (
    <Tabs value={value} onChange={(_, next: ActivityFilter) => onChange(next)} aria-label={t('activity_v2_filter_label')} variant="scrollable" scrollButtons={false} sx={pillTabs}>
      {ACTIVITY_FILTERS.map(filter => <Tab key={filter} value={filter} id={activityTabId(filter)} aria-controls={ACTIVITY_PANEL_ID} label={
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>
          {t(LABEL_KEYS[filter])}
          {showCounts && (filter === 'pending' && counts.pending > 0
            ? <Box component="span" sx={{ ...tabCount, color: theme => theme.tokens.textOnAccent, bgcolor: theme => theme.tokens.warning }}>{counts.pending}</Box>
            : <Box component="span" sx={{ ...tabCount, bgcolor: 'transparent', color: 'text.secondary', fontWeight: 500, px: 0, ml: 0.75, minWidth: 0 }}>{counts[filter]}</Box>)}
        </Box>} />)}
    </Tabs>
  )
}
