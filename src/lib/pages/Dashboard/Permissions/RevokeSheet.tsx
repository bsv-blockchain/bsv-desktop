/**
 * The confirmation before revoking one permission or several: each one listed under its app,
 * what it costs (a small wallet transaction per app) and that the app will ask again. Revoking
 * spends the permission on chain, so there is no undo: this step is the safety. While it runs
 * the sheet can't be closed and says how far it has got.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Box, Button, Stack, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import BottomSheet from '../../../components/BottomSheet'
import AppTile from '../../../components/AppTile'
import { planRevoke, type PermissionRow } from './permissionsModel'

export default function RevokeSheet({ rows, appName, appIcon, describe, onClose, onConfirm, onExited }: {
  /** what to revoke; null when closed */
  rows: PermissionRow[] | null
  appName: (app: string) => string
  appIcon: (app: string) => string | undefined
  /** the row's words, as the list shows them */
  describe: (row: PermissionRow) => ReactNode
  onClose: () => void
  onConfirm: (rows: PermissionRow[], onProgress: (finished: number, total: number) => void) => Promise<void>
  onExited?: () => void
}) {
  const { t } = useTranslation()
  const baseId = useId()
  const [shown, setShown] = useState<PermissionRow[]>([])
  const [progress, setProgress] = useState<{ finished: number; total: number } | null>(null)
  // Keep the last rows while the sheet slides away.
  useEffect(() => { if (rows) { setShown(rows); setProgress(null) } }, [rows])
  const plan = planRevoke(shown)
  const busy = progress !== null
  const single = plan.total === 1
  const confirm = async () => {
    if (!plan.total || busy) return
    setProgress({ finished: 0, total: plan.total })
    try { await onConfirm(shown, (finished, total) => setProgress({ finished, total })) }
    finally { setProgress(null) }
  }
  const progressText = busy ? t('perms_revoke_progress', { done: Math.min(progress.finished + 1, progress.total), total: progress.total }) : ''

  return <BottomSheet open={!!rows} onClose={onClose} busy={busy}
    title={single ? t('perms_revoke_title_one') : t('perms_revoke_title_many')}
    description={t('perms_revoke_body')}
    DialogProps={{ TransitionProps: { onExited } }}
    actions={<>
      <Button onClick={onClose} disabled={busy} sx={{ borderRadius: 999, px: 2 }}>{t('appsx_cancel')}</Button>
      <Button variant="contained" color="error" disableElevation onClick={() => void confirm()} aria-disabled={busy || undefined} aria-describedby={`${baseId}-cost`} sx={{ borderRadius: 999, px: 2.5, fontWeight: 600 }}>
        {busy ? progressText : single ? t('perms_revoke') : t('perms_revoke_many', { n: plan.total })}
      </Button>
    </>}>
    <Stack component="ul" gap={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {plan.batches.map(batch => <Box component="li" key={batch.app}>
        <Stack direction="row" alignItems="center" gap={1.25} sx={{ mb: 0.5 }}>
          <AppTile name={appName(batch.app)} icon={appIcon(batch.app)} domain={batch.app} size={24} />
          <Typography variant="subtitle2" noWrap sx={{ minWidth: 0 }}>{appName(batch.app)}</Typography>
        </Stack>
        <Box component="ul" sx={{ m: 0, pl: 4.75, color: 'text.secondary' }}>
          {batch.rows.map(row => <Typography component="li" variant="body2" key={row.id} sx={{ py: 0.25 }}>{describe(row)}</Typography>)}
        </Box>
      </Box>)}
    </Stack>
    <Typography id={`${baseId}-cost`} variant="body2" color="text.secondary" sx={{ mt: 2 }}>
      {plan.batches.length > 1 ? t('perms_revoke_cost_many') : t('perms_revoke_cost_one')}
    </Typography>
    <Box role="status" sx={visuallyHidden}>{progressText}</Box>
  </BottomSheet>
}
