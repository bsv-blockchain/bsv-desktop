import { isIdentifier } from '../../../components/sigil/identityDisplay'
/**
 * An app's page, as the stores show one: banner (if the listing has one), icon, name and
 * publisher, the one action (Get, or Open once you use it) and Manage access, then the full
 * description, screenshots, what's new and tags. Opened by clicking a directory card.
 */
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { Box, Button, Link, Stack, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import type { WalletInterface } from '@bsv/sdk'

import BottomSheet from '../../../components/BottomSheet'
import AppTile from '../../../components/AppTile'
import { InformationCircleOutlineIcon, OpenOutlineIcon, SettingsOutlineIcon, ShieldCheckmarkOutlineIcon } from '../../../components/icons'
import IdentifierRow from '../../../components/sigil/IdentifierRow'
import SigilFace from '../../../components/sigil/SigilFace'
import { identityName } from '../../../utils/identityNames'
import { WalletContext } from '../../../WalletContext'
import { categoryLabel, isNew, launchableUrl, type AppCard } from './appsModel'
import { AppTrustWarning, useAppTrust, VerifiedBadge } from '../../../components/permissions/AppTrustBadge'

export default function AppDetailsSheet({ app, connected, onClose, onOpen, onManage, children }: {
  app: AppCard | null
  /** more about it, under the header (Home adds what the app may do with your wallet) */
  children?: ReactNode
  connected: boolean
  onClose: () => void
  onOpen: (app: AppCard) => void
  onManage: (app: AppCard) => void
}) {
  const { t, i18n } = useTranslation()
  const { managers, adminOriginator } = useContext(WalletContext)
  // Keep showing the app while the sheet slides away.
  const [shown, setShown] = useState<AppCard | null>(app)
  useEffect(() => { if (app) setShown(app) }, [app])
  const [publisherName, setPublisherName] = useState('')
  useEffect(() => {
    setPublisherName('')
    if (!app?.publisher) return
    let alive = true
    void identityName(managers.permissionsManager as WalletInterface | undefined, adminOriginator, app.publisher).then(name => { if (alive) setPublisherName(name) })
    return () => { alive = false }
  }, [app?.publisher, managers.permissionsManager, adminOriginator])

  // Verified (certified publisher, matching site) and a name that claims another site.
  const trust = useAppTrust((app ?? shown)?.domain ?? '', (app ?? shown)?.name)

  const view = app ?? shown
  if (!view) return null
  const href = launchableUrl(view)
  // Directory listings carry a publisher, a release date or a category; an app known only from using it doesn't.
  const listed = !!(view.publisher || view.releasedAt || view.category)
  const byName = publisherName || trust.publisherName
  const released = view.releasedAt ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(view.releasedAt) : ''
  const facts = [view.category ? categoryLabel(view.category) : '', released ? t('apps_details_released', { date: released }) : '', connected ? '' : t('apps_opens_in_browser')].filter(Boolean).join(' · ')

  /**
   * Icon, name, publisher and facts, and the action at the row's end. With a banner it sits on the
   * picture, white over a dark matte that rises from the bottom; without one, on the sheet.
   */
  const onImage = !!view.banner
  const header = <Stack direction="row" gap={2} alignItems="center" sx={onImage ? { color: '#fff' } : { mt: 4 }}>
    <Box sx={onImage ? { borderRadius: '14px', boxShadow: '0 4px 16px rgba(0,0,0,0.4)' } : undefined}><AppTile name={view.name} icon={view.icon} domain={view.domain} size={onImage ? 64 : 72} /></Box>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" gap={1}>
        <Typography id="app-details-name" variant="h4" component="h2" noWrap sx={onImage ? { color: '#fff', textShadow: '0 1px 8px rgba(0,0,0,0.4)' } : undefined}>{view.name}</Typography>
        {trust.verified && <VerifiedBadge focusable sx={onImage ? { color: '#000', bgcolor: '#fff' } : undefined} />}
        {isNew(view) && <Box component="span" sx={{ typography: 'caption', fontWeight: 700, px: 0.75, borderRadius: 999, ...(onImage ? { color: '#000', bgcolor: '#fff' } : { color: 'background.paper', bgcolor: 'text.primary' }) }}>{t('apps_new')}</Box>}
      </Stack>
      {/* Who made it (when known) and its address, a link to the site in your browser */}
      <Typography variant="body2" noWrap sx={{ color: onImage ? 'rgba(255,255,255,0.85)' : 'text.secondary' }}>
        {byName && <>{t('apps_details_by', { name: byName })}{' · '}</>}
        {href
          ? <Link href={href} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit" onClick={event => { event.preventDefault(); onOpen(view) }}
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, verticalAlign: 'bottom', fontWeight: 500 }}>
              {view.domain}<OpenOutlineIcon aria-hidden="true" sx={{ fontSize: 14 }} /><Box component="span" sx={visuallyHidden}> {t('apps_opens_in_browser')}</Box>
            </Link>
          : view.domain}
      </Typography>
      {facts && <Typography variant="caption" sx={{ color: onImage ? 'rgba(255,255,255,0.7)' : 'text.secondary' }}>{facts}</Typography>}
    </Box>
    {/* The one action at the end of the header row, as the stores place it; Manage beside it once connected. */}
    <Stack direction="row" gap={1} alignItems="center" sx={{ flexShrink: 0, alignSelf: 'center' }}>
      {connected && <Button startIcon={<SettingsOutlineIcon sx={{ fontSize: 17 }} />} onClick={() => onManage(view)} aria-label={t('home_manage_access_for', { name: view.name })}
        sx={{ borderRadius: 999, px: 2, ...(onImage ? { color: '#fff', bgcolor: 'rgba(255,255,255,0.16)', backdropFilter: 'blur(8px)', '&:hover': { bgcolor: 'rgba(255,255,255,0.24)' } } : { color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillSecondary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fill } }) }}>{t('apps_details_manage')}</Button>}
      <Tooltip title={connected ? '' : t('apps_get_hint')}><Button variant="contained" endIcon={<OpenOutlineIcon sx={{ fontSize: 16 }} />} onClick={() => onOpen(view)} aria-describedby={connected ? undefined : 'app-details-get-hint'}
        sx={{ borderRadius: 999, px: 2.5, fontWeight: 600, ...(onImage ? { color: '#000', bgcolor: '#fff', '&:hover': { bgcolor: 'rgba(255,255,255,0.88)' } } : {}) }}>{connected ? t('apps_menu_open') : t('apps_get')}</Button></Tooltip>
      {!connected && <Box component="span" id="app-details-get-hint" sx={visuallyHidden}>{t('apps_get_hint')}</Box>}
    </Stack>
  </Stack>

  return <BottomSheet open={!!app} onClose={onClose} width="md" labelledBy="app-details-name"
    hero={onImage ? <Box sx={{ position: 'relative' }}>
      <Box component="img" src={view.banner} alt="" sx={{ display: 'block', width: '100%', aspectRatio: '12 / 5', objectFit: 'cover', bgcolor: '#111' }} />
      {/* The matte: clear at the top, deep at the bottom, so white text reads on any banner. */}
      <Box aria-hidden="true" sx={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(0,0,0,0) 30%, rgba(0,0,0,0.55) 62%, rgba(0,0,0,0.88) 100%)' }} />
      <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, px: 3, pb: 2.5 }}>{header}</Box>
    </Box> : undefined}>
    {!onImage && header}
    <AppTrustWarning mismatch={trust.nameMismatch} sx={{ mt: 3 }} />
    {children}

    {view.description && <Typography variant="body1" sx={{ mt: 3, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{view.description}</Typography>}

    {view.screenshots && view.screenshots.length > 0 && <Box component="section" aria-label={t('apps_details_screenshots')} sx={{ mt: 3 }}>
      <Stack direction="row" gap={1.5} sx={{ overflowX: 'auto', pb: 1, scrollSnapType: 'x mandatory' }}>
        {view.screenshots.map(url => <Box key={url} component="img" src={url} alt="" loading="lazy" sx={{ height: 220, borderRadius: 2.5, flexShrink: 0, scrollSnapAlign: 'start', bgcolor: theme => theme.tokens.fillTertiary }} />)}
      </Stack>
    </Box>}

    {view.changelog && <Box sx={{ mt: 3 }}>
      <Typography variant="subtitle2" component="h3">{t('apps_details_whats_new')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, whiteSpace: 'pre-line' }}>{view.changelog}</Typography>
    </Box>}

    {view.tags && view.tags.length > 0 && <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mt: 3 }}>
      {view.tags.slice(0, 12).map(tag => <Box key={tag} component="span" sx={{ typography: 'caption', px: 1, py: 0.25, borderRadius: 999, color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary }}>{tag}</Box>)}
    </Stack>}
    {/* Where it comes from: listed in the app directory or not (its release date is in the header); and who published it,
        by identity key, to copy and check. */}
    <Stack direction="row" gap={1} alignItems="flex-start" sx={{ mt: 3, pt: 2, borderTop: theme => `1px solid ${theme.tokens.hairline}`, color: 'text.secondary' }}>
      {listed ? <ShieldCheckmarkOutlineIcon aria-hidden="true" sx={{ fontSize: 16, mt: '2px' }} /> : <InformationCircleOutlineIcon aria-hidden="true" sx={{ fontSize: 16, mt: '2px' }} />}
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="caption" component="p" sx={{ textWrap: 'pretty' }}>
          {listed ? t('apps_details_listed') : t('apps_details_not_listed')}
        </Typography>
        {view.publisher && <Stack direction="row" alignItems="center" gap={0.5} sx={{ mt: 0.25 }}>
          <Typography variant="caption">{t('apps_details_publisher_key')}</Typography>
          {isIdentifier(view.publisher) && <SigilFace recipient={view.publisher} kind="identity" size={32} />}
          <IdentifierRow value={view.publisher} showName={isIdentifier(view.publisher)} copyLabel={t('apps_details_copy_publisher_key')} />
        </Stack>}
      </Box>
    </Stack>
  </BottomSheet>
}
