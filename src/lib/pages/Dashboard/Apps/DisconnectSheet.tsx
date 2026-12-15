/**
 * The confirmation before "Disconnect unused apps": which apps, ticked (pinned ones left
 * unticked), what it does, and that it can't be undone. Revoking spends permission tokens on
 * chain, so there is no undo toast: this step is the safety. While it runs the sheet can't be
 * closed and says how far it has got.
 */
import { useEffect, useId, useState } from 'react'
import { Box, Button, Checkbox, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import BottomSheet from '../../../components/BottomSheet'
import AppTile from '../../../components/AppTile'
import { relativeTime, type AppCard } from './appsModel'

export default function DisconnectSheet({ open, apps, ticked: initiallyTicked, onClose, onConfirm, onExited }: {
  open: boolean
  /** the apps offered (the stale ones) */
  apps: AppCard[]
  /** the domains ticked when the sheet opens */
  ticked: string[]
  onClose: () => void
  /** revokes the chosen apps; reports progress as it goes */
  onConfirm: (domains: string[], onProgress: (finished: number, total: number) => void) => Promise<void>
  /** after the sheet has slid away (for putting focus back) */
  onExited?: () => void
}) {
  const { t, i18n } = useTranslation()
  const baseId = useId()
  const [ticked, setTicked] = useState<Set<string>>(new Set(initiallyTicked))
  const [progress, setProgress] = useState<{ finished: number; total: number } | null>(null)
  // A fresh choice each time it opens.
  useEffect(() => { if (open) { setTicked(new Set(initiallyTicked)); setProgress(null) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const busy = progress !== null
  const chosen = apps.filter(app => ticked.has(app.domain)).map(app => app.domain)
  const toggle = (domain: string) => setTicked(prev => { const next = new Set(prev); if (next.has(domain)) next.delete(domain); else next.add(domain); return next })
  const confirm = async () => {
    if (!chosen.length || busy) return
    setProgress({ finished: 0, total: chosen.length })
    try { await onConfirm(chosen, (finished, total) => setProgress({ finished, total })) }
    finally { setProgress(null) }
  }
  const now = Date.now()

  return <BottomSheet open={open} onClose={onClose} busy={busy} title={t('appsx_disconnect_unused')} description={t('appsx_disconnect_body')}
    DialogProps={{ TransitionProps: { onExited } }}
    actions={<>
      <Button onClick={onClose} disabled={busy} sx={{ borderRadius: 999, px: 2 }}>{t('appsx_cancel')}</Button>
      <Button variant="contained" color="error" disableElevation onClick={() => void confirm()} disabled={!chosen.length && !busy} aria-disabled={busy || undefined} aria-describedby={`${baseId}-undo`} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>
        {busy ? t('appsx_disconnect_progress', { done: Math.min(progress.finished + 1, progress.total), total: progress.total }) : t('appsx_disconnect_confirm', { count: chosen.length })}
      </Button>
    </>}>
    <Box component="fieldset" disabled={busy} sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
      <Typography component="legend" variant="subtitle2" sx={{ mb: 1 }}>{t('appsx_disconnect_choose')}</Typography>
      <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} gap={0.5}>
        {apps.map((app, index) => {
          const labelId = `${baseId}-app-${index}`
          const when = relativeTime(app.lastUsed, now, i18n.language)
          return <Box component="li" key={app.domain}>
            <Stack component="label" direction="row" alignItems="center" gap={1.5} sx={{ px: 1, py: 0.75, borderRadius: 3, cursor: busy ? 'default' : 'pointer', '&:hover': { bgcolor: theme => busy ? undefined : theme.tokens.fillTertiary } }}>
              <Checkbox checked={ticked.has(app.domain)} onChange={() => toggle(app.domain)} inputProps={{ 'aria-labelledby': labelId, 'aria-describedby': `${labelId}-meta` }} sx={{ p: 0.75 }} />
              <AppTile name={app.name || app.domain} icon={app.icon} domain={app.domain} size={32} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography id={labelId} variant="body2" noWrap sx={{ fontWeight: 600 }}>{app.name}</Typography>
                <Typography id={`${labelId}-meta`} variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                  {[app.domain, when ? t('apps_v2_last_used', { when }) : t('apps_not_used_lately'), app.isPinned ? t('appsx_pinned_tag') : ''].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
            </Stack>
          </Box>
        })}
      </Stack>
    </Box>
    <Typography id={`${baseId}-undo`} variant="body2" color="text.secondary" sx={{ mt: 2 }}>{t('appsx_disconnect_cant_undo')}</Typography>
    {/* progress, read out as it changes (the button keeps focus and shows it too) */}
    <Box role="status" sx={visuallyHidden}>
      {busy ? t('appsx_disconnect_progress', { done: Math.min(progress.finished + 1, progress.total), total: progress.total }) : ''}
    </Box>
  </BottomSheet>
}
