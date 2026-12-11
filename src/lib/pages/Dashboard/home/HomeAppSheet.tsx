/**
 * An app from Home's list, in the same sheet as the Apps section's app page: its icon, name,
 * publisher and Verified badge, Open app (its website, in your browser) and Manage access; then
 * what it may do with your wallet ("Your connection": when it last used it, its spending this
 * month against its limit, whether it can see your certificates); then, if the app directory
 * lists it, its description, screenshots and what's new. The directory is read once, when a
 * sheet first opens, and kept for the session; until then (or if it can't be read) the sheet
 * shows what the wallet itself knows.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Box, Stack, Typography } from '@mui/material'
import { alpha, type Theme } from '@mui/material/styles'
import { AppCatalog as AppCatalogAPI } from 'metanet-apps'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../../WalletContext'
import { openUrl } from '../../../utils/openUrl'
import { primeAppListings } from '../../../components/permissions/appTrust'
import AppDetailsSheet from '../Apps/AppDetailsSheet'
import { useAppAccess } from '../Apps/useAppAccess'
import { bare, catalogCards, launchableUrl, relativeTime, spendUsage, type AppCard } from '../Apps/appsModel'
import type { RecentApp } from '../Apps/getApps'

/** the directory, read once per network for the session */
const directories = new Map<string, Promise<AppCard[]>>()
function directory(chain: string): Promise<AppCard[]> {
  const network = chain === 'main' ? 'mainnet' : 'testnet'
  let pending = directories.get(network)
  if (!pending) {
    const apps = new AppCatalogAPI({ networkPreset: network }).findApps()
    primeAppListings(network, apps.then(list => list.map(({ metadata }) => ({ domain: metadata.domain, url: metadata.httpURL, publisher: metadata.publisher }))))
    pending = apps.then(catalogCards)
    // a failed read is tried again next time a sheet opens
    pending.catch(() => directories.delete(network))
    directories.set(network, pending)
  }
  return pending
}

/** The wallet's record of the app, with the directory's listing (if it has one) filled in. */
export function withListing(app: RecentApp, listing: AppCard | undefined): AppCard {
  const own: AppCard = { name: app.name || app.domain, description: '', domain: app.domain, icon: app.iconImageUrl, isPinned: !!app.isPinned, lastUsed: app.timestamp }
  return listing ? { ...listing, name: listing.name || own.name, icon: listing.icon || own.icon, isPinned: own.isPinned, lastUsed: own.lastUsed } : own
}

export default function HomeAppSheet({ app, onClose }: { app: RecentApp | null; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { chain } = useContext(WalletContext)
  const [listings, setListings] = useState<AppCard[]>([])
  useEffect(() => {
    if (!app) return
    let alive = true
    directory(chain).then(list => { if (alive) setListings(list) }, () => { /* the wallet's own record is enough */ })
    return () => { alive = false }
  }, [app, chain])

  // Keep the last app while the sheet slides away.
  const [last, setLast] = useState<RecentApp | null>(app)
  useEffect(() => { if (app) setLast(app) }, [app])
  const view = app ?? last
  const card = useMemo(() => view ? withListing(view, listings.find(listing => bare(listing.domain) === bare(view.domain))) : null, [view, listings])
  const cards = useMemo(() => card ? [card] : [], [card])
  const { access } = useAppAccess(cards, !!app)
  if (!card) return null
  const granted = access[bare(card.domain)]
  const usage = spendUsage(granted)
  const numbers = new Intl.NumberFormat(i18n.language)
  const used = relativeTime(card.lastUsed, Date.now(), i18n.language)

  const row = (term: string, value: React.ReactNode) => <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 34%) 1fr', gap: 2, py: 1.25, alignItems: 'center', '& + &': { borderTop: (theme: Theme) => `1px solid ${theme.tokens.hairline}` } }}>
    <Typography component="dt" variant="body2" color="text.secondary">{term}</Typography>
    <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 500, minWidth: 0 }}>{value}</Typography>
  </Box>

  const spending = granted === undefined ? '…'
    : !(granted.spend > 0) ? t('home_app_asks_each_payment')
      : usage ? <Stack gap={0.75}>
          <span>{usage.level === 'reached' ? t('appsx_limit_reached') : t('appsx_usage', { spent: numbers.format(usage.spent), limit: numbers.format(usage.limit) })}</span>
          <Box aria-hidden="true" sx={{ width: '100%', maxWidth: 220, height: 4, borderRadius: 999, bgcolor: (theme: Theme) => alpha(theme.palette.text.primary, 0.1), overflow: 'hidden' }}>
            <Box sx={{ width: `${usage.percent}%`, minWidth: usage.spent > 0 ? 4 : 0, height: '100%', borderRadius: 999, bgcolor: usage.level === 'ok' ? 'text.primary' : 'warning.main' }} />
          </Box>
        </Stack>
        : t('home_app_limit', { limit: numbers.format(granted.spend) })

  return <AppDetailsSheet app={app ? card : null} connected onClose={onClose}
    onOpen={target => { const href = launchableUrl(target); if (href) void openUrl(href) }}
    onManage={target => { onClose(); history.push(`/dashboard/manage-app/${encodeURIComponent(target.domain)}`) }}>
    <Box component="section" aria-labelledby="home-app-connection" sx={{ mt: 3 }}>
      <Typography id="home-app-connection" component="h3" sx={{ typography: 'caption', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'text.secondary', mb: 0.5 }}>{t('home_app_connection')}</Typography>
      <Box component="dl" sx={{ m: 0, px: 2, borderRadius: 3, bgcolor: (theme: Theme) => theme.tokens.fillTertiary }}>
        {row(t('home_app_last_used'), used || t('home_app_not_recorded'))}
        {row(t('home_app_spending'), spending)}
        {row(t('home_app_certificates'), granted === undefined ? '…' : granted.identity ? t('home_app_can_see_certs') : t('home_app_cant_see_certs'))}
        {card.isPinned && row(t('appsx_pinned_tag'), t('home_app_pinned_yes'))}
      </Box>
    </Box>
  </AppDetailsSheet>
}
