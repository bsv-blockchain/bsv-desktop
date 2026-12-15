/**
 * Settings → Blocked apps: the apps this wallet profile blocked from a prompt ("Don't allow and
 * block"), each with Unblock. A blocked app's requests are refused without asking
 * (requestGate.ts); unblocking lets it ask again.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Box, Button, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import BottomSheet from '../BottomSheet'
import AppTile from '../AppTile'
import { WalletContext } from '../../WalletContext'
import { BLOCKED_APPS_CHANGED_EVENT, browserStorage, listBlockedApps, unblockAppNow, type BlockedApp } from './blockedApps'

/** The open profile's blocked apps, kept current as apps are blocked and unblocked. */
export function useBlockedApps (): { apps: BlockedApp[]; identityKey: string } {
  const { activeProfile } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey || ''
  const read = useCallback(() => {
    const storage = browserStorage()
    return storage && identityKey ? listBlockedApps(storage, identityKey) : []
  }, [identityKey])
  const [apps, setApps] = useState<BlockedApp[]>(read)
  useEffect(() => {
    setApps(read())
    const sync = () => setApps(read())
    window.addEventListener(BLOCKED_APPS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(BLOCKED_APPS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [read])
  return { apps, identityKey }
}

export default function BlockedAppsSheet ({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { apps, identityKey } = useBlockedApps()
  // After an unblock, focus moves to the next row's Unblock (or the one before, or the empty
  // message), never back to the page behind (WCAG 2.4.3).
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const emptyRef = useRef<HTMLParagraphElement | null>(null)
  const refocus = useRef<number | null>(null)
  useEffect(() => {
    if (refocus.current === null) return
    const index = Math.min(refocus.current, apps.length - 1)
    refocus.current = null
    if (index >= 0) buttons.current[index]?.focus()
    else emptyRef.current?.focus()
  }, [apps])
  const unblock = (app: BlockedApp, index: number) => {
    refocus.current = index
    unblockAppNow(app.origin, identityKey)
  }
  const date = (ms: number) => {
    try { return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(ms) } catch { return '' }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title={t('prompts_blocked_apps_title')} description={t('prompts_blocked_apps_body')} width="xs">
      {apps.length === 0 ? (
        <Typography ref={emptyRef} tabIndex={-1} variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3, outline: 'none' }}>{t('prompts_blocked_apps_empty')}</Typography>
      ) : (
        <Box component="ul" aria-label={t('prompts_blocked_apps_title')} sx={{
          listStyle: 'none', p: 0, m: 0, borderRadius: '14px', overflow: 'hidden',
          bgcolor: theme => theme.tokens.fillTertiary,
        }}>
          {apps.map((app, i) => {
            const nameId = `blocked-app-${i}`
            return (
              <Box component="li" key={app.origin} sx={{
                position: 'relative', display: 'flex', alignItems: 'center', gap: 1.5, px: 1.5, py: 1, minHeight: 56,
                '&::before': i > 0 ? { content: '""', position: 'absolute', top: 0, left: theme => theme.spacing(7), right: 0, height: '1px', bgcolor: 'divider' } : undefined,
              }}>
                <AppTile name={app.origin} domain={app.origin} size={32} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography id={nameId} variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{app.origin}</Typography>
                  {date(app.blockedAt) && (
                    <Typography variant="caption" color="text.secondary">{t('prompts_blocked_on', { date: date(app.blockedAt) })}</Typography>
                  )}
                </Box>
                <Button
                  ref={(el: HTMLButtonElement | null) => { buttons.current[i] = el }}
                  size="small"
                  onClick={() => unblock(app, i)}
                  aria-describedby={nameId}
                  sx={{ flexShrink: 0, minHeight: 36, px: 1.5, borderRadius: 999, textTransform: 'none', fontWeight: 600, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary, '&:hover': { bgcolor: theme => theme.tokens.fill } }}
                >
                  {t('prompts_unblock')}
                </Button>
              </Box>
            )
          })}
        </Box>
      )}
    </BottomSheet>
  )
}
