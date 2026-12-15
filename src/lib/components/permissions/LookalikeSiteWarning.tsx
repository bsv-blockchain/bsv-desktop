/**
 * Look-alike site addresses in the permission prompts (lookalikeSite.ts), as BSV Browser warns:
 *   - useSiteLookalike(originator): the known site the asking site imitates, or '' (compared with
 *     sites approved before at once, and with the app directory once it has loaded);
 *   - <LookalikeSiteWarning>: "Check this address", announced (role="alert") and never collapsed.
 *     When the app's name also mentions another site, that sentence joins the same card.
 * A prompt with this warning makes its approve button "… anyway" and drops the ⌘↵ shortcut, so
 * allowing is a deliberate click (PermissionActions' `deliberate`).
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { Box, Typography, type SxProps, type Theme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { Utils } from '@bsv/sdk'

import { WalletContext } from '../../WalletContext'
import { AlertCircleOutlineIcon } from '../icons'
import { directoryListings } from './AppTrustBadge'
import { approvedSites, type HistoryStorage } from './approvalHistory'
import { findLookalikeSite, knownSiteHosts } from './lookalikeSite'
import type { AppListing, NameMismatch } from './appTrust'

const storage = (): HistoryStorage | null => {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null } catch { return null }
}

/**
 * The known site `originator` imitates ('' when none, or until there is something to compare).
 * Sites approved before answer at once; the directory joins when it loads (cached per session).
 */
export function useSiteLookalike (originator: string | undefined): string {
  const { activeProfile, chain } = useContext(WalletContext)
  const scope = useMemo(() => {
    try { return activeProfile?.id ? Utils.toBase64(activeProfile.id) : '' } catch { return '' }
  }, [activeProfile])
  const network = chain === 'main' ? 'mainnet' : 'testnet'
  const [listings, setListings] = useState<AppListing[]>([])
  useEffect(() => {
    if (!originator) return
    let alive = true
    void directoryListings(network).then(found => { if (alive) setListings(found) }, () => { /* no directory: approved sites still count */ })
    return () => { alive = false }
  }, [network, originator])
  return useMemo(() => {
    if (!originator) return ''
    const store = storage()
    const approved = store ? approvedSites(store, scope) : []
    return findLookalikeSite(originator, knownSiteHosts(approved, listings)) ?? ''
  }, [originator, scope, listings])
}

/** A translated sentence with the host isolated from the text around it (RTL-safe, read as written). */
function WithHost ({ i18nKey, host, values = {} }: { i18nKey: string; host: string; values?: Record<string, string> }) {
  const { t } = useTranslation()
  const mark = '⁣host⁣'
  const text = t(i18nKey, { ...values, host: mark })
  const at = text.indexOf(mark)
  const bdi = <Box component="bdi" dir="ltr" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{host}</Box>
  if (at < 0) return <>{text}</>
  return <>{text.slice(0, at)}{bdi}{text.slice(at + mark.length)}</>
}

/**
 * "Check this address: this address looks like {{host}}." Error tint with an icon and a title in
 * primary ink (the colour is never the only signal, and the title keeps 4.5:1 on the tint).
 */
export function LookalikeSiteWarning ({ id, lookalikeOf, mismatch, sx }: { id?: string; lookalikeOf: string; mismatch?: NameMismatch | null; sx?: SxProps<Theme> }) {
  const { t } = useTranslation()
  if (!lookalikeOf) return null
  return (
    <Box id={id} role="alert" data-site-lookalike={lookalikeOf} sx={[{
      display: 'flex', alignItems: 'flex-start', gap: 1.25, px: 1.75, py: 1.5, mb: 2, borderRadius: '12px',
      // The same wash as the app's error notes (Theme MuiAlert standardError), so both modes match.
      bgcolor: theme => `color-mix(in srgb, ${theme.tokens.error} ${theme.palette.mode === 'dark' ? 16 : 8}%, transparent)`,
    }, ...(Array.isArray(sx) ? sx : [sx])]}>
      <AlertCircleOutlineIcon aria-hidden="true" sx={{ fontSize: 20, mt: '1px', flexShrink: 0, color: theme => theme.tokens.error }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="p" variant="body2" sx={{ fontWeight: 700 }}>{t('perm_lookalike_title')}</Typography>
        <Typography component="p" variant="caption" sx={{ mt: '2px', color: 'text.primary', overflowWrap: 'anywhere' }}>
          <WithHost i18nKey="perm_lookalike_body" host={lookalikeOf} />
        </Typography>
        {mismatch && (
          <Typography component="p" variant="caption" sx={{ mt: 0.5, color: 'text.primary', overflowWrap: 'anywhere' }}>
            {t('trustx_name_mismatch', { claimed: mismatch.claimed, domain: mismatch.domain })}
          </Typography>
        )}
      </Box>
    </Box>
  )
}
