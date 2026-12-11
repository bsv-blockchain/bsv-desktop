/**
 * The app trust signal (appTrust.ts) on screen:
 *   - useAppTrust(originator, manifestName?, listing?): verified, publisher name, name mismatch;
 *   - <AppTrustBadge>: a small "Verified" chip with a check, only when verified;
 *   - <AppTrustWarning>: a warning when the app's name mentions another site.
 * Unknown is quiet: no badge, no warning, nothing waits on the lookup.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { Alert, Box, Tooltip, type SxProps, type Theme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import type { IdentityCertificate, WalletInterface } from '@bsv/sdk'
import { AppCatalog } from 'metanet-apps'

import { WalletContext } from '../../WalletContext'
import { CheckmarkCircleIcon } from '../icons'
import { cachedAppListings, checkAppTrust, findNameMismatch, type AppListing, type AppTrustLookups, type NameMismatch } from './appTrust'

export type { AppListing, NameMismatch } from './appTrust'

export interface AppTrustState {
  verified: boolean
  publisherName?: string
  nameMismatch?: NameMismatch | null
  loading: boolean
}

/** One id per wallet object, so two wallets (networks, profiles) never share an answer. */
const walletIds = new WeakMap<object, number>()
let nextWalletId = 1
const walletId = (wallet: object) => {
  if (!walletIds.has(wallet)) walletIds.set(wallet, nextWalletId++)
  return walletIds.get(wallet)!
}

/** The app directory (metanet-apps) for a network, loaded once per session (see cachedAppListings). */
export function directoryListings (network: 'mainnet' | 'testnet'): Promise<AppListing[]> {
  return cachedAppListings(network, async () => (await new AppCatalog({ networkPreset: network }).findApps())
    .map(({ metadata }) => ({ domain: metadata.domain, url: metadata.httpURL, publisher: metadata.publisher })))
}

/**
 * Whether an app is verified, and whether its name claims another site. `listing` is optional:
 * the Apps page passes the directory entry it has (or `null` for an app it knows isn't listed);
 * without it the directory is loaded once per session.
 */
export function useAppTrust(originator: string, manifestName?: string, listing?: AppListing | null): AppTrustState {
  const { managers, adminOriginator, settings, chain } = useContext(WalletContext)
  const wallet = managers?.permissionsManager as unknown as WalletInterface | undefined
  const trustedCertifiers = useMemo(() => (settings?.trustSettings?.trustedCertifiers ?? []).map((certifier: { identityKey: string }) => certifier.identityKey), [settings?.trustSettings?.trustedCertifiers])
  const nameMismatch = useMemo(() => findNameMismatch(originator, manifestName), [originator, manifestName])
  const listingKey = listing === null ? 'none' : listing ? `${listing.domain}|${listing.url ?? ''}|${listing.publisher ?? ''}` : ''
  const [state, setState] = useState<{ key: string; verified: boolean; publisherName?: string; loading: boolean }>({ key: '', verified: false, loading: false })
  const key = `${originator}|${listingKey}|${chain}|${trustedCertifiers.join(',')}`

  useEffect(() => {
    if (!wallet || !originator || !trustedCertifiers.length) { setState({ key, verified: false, loading: false }); return }
    let alive = true
    setState({ key, verified: false, loading: true })
    const network = chain === 'main' ? 'mainnet' : 'testnet'
    const lookups: AppTrustLookups = {
      scope: `${walletId(wallet)}:${chain}`,
      trustedCertifiers,
      findListings: () => directoryListings(network),
      discover: async identityKey => {
        const found = await wallet.discoverByIdentityKey({ identityKey, seekPermission: false }, adminOriginator)
        return (found?.certificates ?? []) as IdentityCertificate[]
      },
    }
    void checkAppTrust(lookups, originator, listing).then(trust => { if (alive) setState({ key, verified: trust.verified, publisherName: trust.publisherName, loading: false }) })
    return () => { alive = false }
  }, [key, wallet, adminOriginator]) // eslint-disable-line react-hooks/exhaustive-deps

  // Until this originator's answer lands, say nothing about it (never a stale badge).
  const current = state.key === key
  return { verified: current && state.verified, publisherName: current ? state.publisherName : undefined, nameMismatch, loading: !current || state.loading }
}

/**
 * The "Verified" chip: a check and the word (the meaning is never in the colour alone).
 * `focusable` lets keyboard users reach the explanation where the chip stands alone (an app's
 * page); in lists it stays out of the Tab order and the word speaks for itself.
 */
export function VerifiedBadge({ focusable = false, size = 'small', sx }: { focusable?: boolean; size?: 'small' | 'medium'; sx?: SxProps<Theme> }) {
  const { t } = useTranslation()
  const small = size === 'small'
  return <Tooltip title={t('trustx_verified_tooltip')} describeChild>
    <Box component="span" tabIndex={focusable ? 0 : undefined} data-app-trust="verified"
      sx={[{
        display: 'inline-flex', alignItems: 'center', gap: 0.375, flexShrink: 0, verticalAlign: 'middle',
        px: small ? 0.75 : 1, py: small ? 0.125 : 0.25, borderRadius: 999,
        typography: 'caption', fontWeight: 600, lineHeight: 1.4, whiteSpace: 'nowrap',
        color: 'text.primary', bgcolor: (theme: Theme) => theme.tokens.fillSecondary,
        '&:focus-visible': { outline: '2px solid', outlineColor: (theme: Theme) => theme.tokens.focusRing, outlineOffset: 2 },
      }, ...(Array.isArray(sx) ? sx : [sx])]}>
      <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: small ? 14 : 16, color: 'success.main' }} />
      {t('trustx_verified')}
    </Box>
  </Tooltip>
}

/** The badge for an app, when it's verified; nothing otherwise (unknown is quiet). */
export default function AppTrustBadge({ originator, manifestName, listing, focusable, size, sx }: {
  originator: string
  manifestName?: string
  listing?: AppListing | null
  focusable?: boolean
  size?: 'small' | 'medium'
  sx?: SxProps<Theme>
}) {
  const { verified } = useAppTrust(originator, manifestName, listing)
  return verified ? <VerifiedBadge focusable={focusable} size={size} sx={sx} /> : null
}

/**
 * The name claims another site: "This app's name mentions paypal.com, but it runs on
 * paypal-login.io." An Alert (role="alert"), so it's announced when it appears.
 */
export function AppTrustWarning({ mismatch, sx }: { mismatch: NameMismatch | null | undefined; sx?: SxProps<Theme> }) {
  const { t } = useTranslation()
  if (!mismatch) return null
  return <Alert severity="warning" sx={sx}>{t('trustx_name_mismatch', { claimed: mismatch.claimed, domain: mismatch.domain })}</Alert>
}
