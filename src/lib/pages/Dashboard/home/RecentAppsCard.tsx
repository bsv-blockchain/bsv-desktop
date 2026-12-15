import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { EmptyState } from '../../../components/art/EmptyState'
import { ConnectedAppsArt } from '../../../components/art/ConnectedAppsArt'
import { Box, Button, ButtonBase, IconButton, Paper, Stack, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AppTile from '../../../components/AppTile'
import HomeAppSheet from './HomeAppSheet'
import { ChevronForwardIcon, SettingsOutlineIcon } from '../../../components/icons'
import type { RecentApp } from '../Apps/getApps'
import { relativeTime } from '../Apps/appsModel'

/** Pinned first, then the most recently used. */
export function homeApps(apps: RecentApp[], limit = 5): RecentApp[] {
  return [...apps].sort((a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || (b.timestamp || 0) - (a.timestamp || 0)).slice(0, limit)
}

/**
 * The apps used last. A row opens the app's sheet (what it is, what it may do with your wallet,
 * Open app and Manage access); the gear goes straight to Manage access. Nothing connected yet:
 * a way to find apps.
 */
export default function RecentAppsCard({ apps }: { apps: RecentApp[] }) {
  const { t, i18n } = useTranslation()
  const shown = homeApps(apps)
  const now = Date.now()
  const [selected, setSelected] = useState<RecentApp | null>(null)
  // The list only: the home screen's tabs (Activity | App connections) give it its heading and link.
  return (
    <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
      {shown.length
        ? <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>{shown.map((app, index) => {
          const name = app.name || app.domain
          return <Stack component="li" key={app.domain} direction="row" alignItems="center"
            sx={{ position: 'relative', pr: 1, transition: 'background-color 120ms', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary },
              // Hairlines between rows start at the text, as in Recent activity.
              ...(index > 0 ? { '&::before': { content: '""', position: 'absolute', top: 0, left: 68, right: 0, height: '1px', bgcolor: 'divider' } } : {}) }}>
            <ButtonBase onClick={() => setSelected(app)} aria-haspopup="dialog" sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', gap: 1.5, pl: 2.5, pr: 2, py: 1.5, textAlign: 'left', '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2 } }}>
              <AppTile name={name} icon={app.iconImageUrl} domain={app.domain} size={36} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="subtitle2" noWrap title={name}>{name}</Typography>
                {name !== app.domain && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25 }}>{app.domain}</Typography>}
              </Box>
              {/* when it last used the wallet, at the row's end */}
              {app.timestamp > 0 && <Typography component="time" variant="caption" color="text.secondary" noWrap dateTime={new Date(app.timestamp).toISOString()}
                title={new Date(app.timestamp).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })} sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                {relativeTime(app.timestamp, now, i18n.language)}
              </Typography>}
              <ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 16, color: 'text.secondary', '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />
            </ButtonBase>
            <Tooltip title={t('home_manage_access')}><IconButton component={RouterLink} to={`/dashboard/manage-app/${encodeURIComponent(app.domain)}`} size="small" aria-label={t('home_manage_access_for', { name })} sx={{ color: 'text.secondary' }}><SettingsOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
          </Stack>
        })}</Box>
        // Nothing used yet: the same animated picture as Apps' Connected tab, and the way to find apps.
        : <EmptyState compact art={<ConnectedAppsArt scale={0.8} />} title={t('home_apps_empty_title')} body={t('home_apps_empty')} action={{ label: t('home_explore_apps'), to: '/dashboard/apps' }} />}
      <HomeAppSheet app={selected} onClose={() => setSelected(null)} />
    </Paper>
  )
}
