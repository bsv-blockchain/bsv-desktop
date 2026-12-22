import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { visuallyHidden } from '@mui/utils'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, ButtonBase, IconButton, Paper, Stack, Tooltip, Typography, alpha, type Theme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import AppLogo from '../../../components/AppLogo'
import WalletAvatar, { useProfileColor } from '../../../components/WalletAvatar'
import { PROFILE_COLORS } from '../../../services/walletColors'
import { SkeletonBlock, SkeletonRegion } from '../../../components/Skeleton'
import { ShortcutTooltip } from '../../../components/shell/Kbd'
import { EyeOffOutlineIcon, EyeOutlineIcon, LinkOutlineIcon, PencilOutlineIcon, ScanOutlineIcon, SyncOutlineIcon } from '../../../components/icons'
import { WalletContext } from '../../../WalletContext'
import { peerPayLink } from '../Payments/paymentProtocol'
import { toast } from '../../../utils/toast'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import SigilFace from '../../../components/sigil/SigilFace'
import CopyButton from '../../../components/CopyButton'
import TryOutChip from '../../../components/tryout/TryOutChip'
import { HIDE_BALANCE_CHANGED_EVENT, readHideBalance, writeHideBalance } from './homeState'
import BalanceHistoryChart from './BalanceHistoryChart'
import { useTotalSpent } from './useTotalSpent'
import type { WalletAction } from '@bsv/sdk'

const chainNames: Record<string, string> = { test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }

/** "Hide balance": a preference of this computer, shared with the palette command. */
export function useHideBalance(): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(() => readHideBalance())
  useEffect(() => {
    const changed = () => setHidden(readHideBalance())
    window.addEventListener(HIDE_BALANCE_CHANGED_EVENT, changed)
    return () => window.removeEventListener(HIDE_BALANCE_CHANGED_EVENT, changed)
  }, [])
  return [hidden, writeHideBalance]
}

/**
 * The home screen's hero, for what people do on every visit: see the balance, then pay or get
 * paid (Get paid opens Payments on its Get paid tab). An empty wallet leads with Get paid, a funded one with Pay.
 */
export interface QuickPerson { recipient: string; kind: 'identity' | 'address'; name: string; photo?: string }

/**
 * The card goes wide (a container query on its own width, so it follows the page, not the window):
 * from here Pay and Get paid become a row of action tiles (as Phantom's and Coinbase's) with Scan
 * and Payment link beside them, and the quick-pay faces gain their names.
 */
const WIDE = '@container balance (min-width: 760px)'
const NARROW_ONLY = { [WIDE]: { display: 'none' } } as const
const WIDE_ONLY = { display: 'none', [WIDE]: { display: 'flex' } } as const

/** One action tile: a round icon over its label; `primary` is the ink one (the action that leads), the rest solid white (black in dark mode). */
function ActionTile({ icon, label, primary = false, to, onClick, badge, badgeLabel, shortcut }: { icon: ReactNode; label: string; primary?: boolean; to?: string; onClick?: () => void; badge?: number; badgeLabel?: string; shortcut?: string }) {
  const tile = <ButtonBase {...(to ? { component: RouterLink, to } : { onClick })} aria-label={badge && badgeLabel ? `${label}, ${badgeLabel}` : undefined}
    sx={{ minWidth: 76, flexDirection: 'column', alignItems: 'center', gap: 0.75, py: 1, px: 1, borderRadius: 3, color: (theme: Theme) => alpha(theme.palette.text.primary, 0.78), transition: 'color 120ms',
      // No fill on the tile: hover lifts the disc (a deeper shadow) and darkens the label.
      '&:hover': { color: 'text.primary' },
      '&:hover .tile-disc': { transform: 'translateY(-1px)', boxShadow: (theme: Theme) => `0 0 0 1px ${theme.tokens.hairline}, 0 6px 14px ${alpha('#000', theme.palette.mode === 'dark' ? 0.55 : 0.16)}` },
      '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
    <Box className="tile-disc" sx={{ position: 'relative', width: 48, height: 48, borderRadius: '50%', display: 'grid', placeItems: 'center', transition: 'transform 120ms, box-shadow 120ms',
      '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      ...(primary
        ? { bgcolor: 'text.primary', color: 'background.paper' }
        : { bgcolor: (theme: Theme) => theme.palette.mode === 'dark' ? '#000' : '#fff', color: 'text.primary', boxShadow: (theme: Theme) => `0 0 0 1px ${theme.tokens.hairline}, 0 1px 3px ${alpha('#000', theme.palette.mode === 'dark' ? 0.4 : 0.08)}` }),
      '& svg': { fontSize: 22 } }}>
      {icon}
      {!!badge && <Box component="span" aria-hidden="true" sx={{ position: 'absolute', top: -4, right: -6, minWidth: 20, height: 20, px: 0.5, borderRadius: 999, display: 'grid', placeItems: 'center', typography: 'caption', fontWeight: 700, lineHeight: 1, bgcolor: 'warning.main', color: '#fff', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}` }}>{badge}</Box>}
    </Box>
    <Typography variant="body2" noWrap sx={{ fontWeight: 600, lineHeight: 1.2, textAlign: 'center' }}>{label}</Typography>
  </ButtonBase>
  return shortcut ? <ShortcutTooltip shortcut={shortcut}>{tile}</ShortcutTooltip> : tile
}

/**
 * The secondary (tonal) button, made opaque: the theme's tonal fill is see-through, which on the
 * profile-tinted card let the tint through. The same fill laid over the card's own surface.
 */
const SOLID_TONAL = {
  '&.MuiButton-outlined': {
    bgcolor: 'background.paper',
    backgroundImage: (theme: Theme) => `linear-gradient(${theme.tokens.fillSecondary}, ${theme.tokens.fillSecondary})`,
    '&:hover': { backgroundImage: (theme: Theme) => `linear-gradient(${theme.tokens.fill}, ${theme.tokens.fill})` },
  },
} as const

export default function BalanceCard({ balance, loading, chain, profileName, remote, identityKey, pendingIn = 0, pendingOut = 0, requests = 0, people = [], actions, totalActions = 0 }: {
  balance: number | null; loading: boolean; chain: string; profileName: string; remote: boolean; identityKey?: string
  /** sats on their way in and out, still waiting to confirm */
  pendingIn?: number; pendingOut?: number
  /** payment requests waiting for an answer */
  requests?: number
  /** favourites and people paid lately, for one-click Pay */
  people?: QuickPerson[]
  /** the newest actions already loaded (useWalletOverview), for the 30-day chart; none: no chart */
  actions?: WalletAction[]; totalActions?: number
}) {
  const { t, i18n } = useTranslation()
  const [hidden, setHidden] = useHideBalance()
  // Tapping the figure swaps it for everything spent since the wallet started, and back.
  const [showSpent, setShowSpent] = useState(false)
  const total = useTotalSpent(showSpent)
  const heading = !showSpent ? t('home_available_balance')
    : total?.since ? t('home_total_spent_since', { date: new Date(total.since).toLocaleDateString(i18n.language, { dateStyle: 'medium' }) })
      : t('home_total_spent')
  const figure = showSpent ? (total ? total.spent : null) : balance
  const profileColor = useProfileColor(identityKey, profileName)
  const { useMessageBox, messageBoxUrl } = useContext(WalletContext)
  const copyPaymentLink = async () => {
    try {
      if (!identityKey) throw new Error('no key')
      await navigator.clipboard.writeText(peerPayLink(identityKey, useMessageBox && messageBoxUrl ? messageBoxUrl : undefined, undefined, undefined, chain))
      toast.success(t('pay_link_copied'))
    } catch { toast.error(t('copy_failed')) }
  }
  const empty = balance === 0
  const pay = <ShortcutTooltip key="pay" shortcut="mod+N"><Button variant={empty ? 'outlined' : 'contained'} component={RouterLink} to="/dashboard/payments?tab=send" startIcon={<ArrowUpRightIcon />} sx={{ minWidth: 124, ...SOLID_TONAL }}>{t('home_pay')}</Button></ShortcutTooltip>
  const getPaid = <ShortcutTooltip key="get-paid" shortcut="mod+shift+N"><Button variant={empty ? 'contained' : 'outlined'} component={RouterLink} to="/dashboard/payments?tab=receive" startIcon={<ArrowDownLeftIcon />} sx={{ minWidth: 124, ...SOLID_TONAL }}>{t('home_get_paid')}</Button></ShortcutTooltip>
  // Requests waiting for an answer: a small count that leads to them.
  const requestsChip = requests > 0 && <Button key="requests" component={RouterLink} to="/dashboard/payments?tab=receive" size="small" sx={{ borderRadius: 999, px: 1.25, py: 0.25, minWidth: 0, color: 'text.primary', fontWeight: 600, bgcolor: theme => alpha(theme.palette.warning.main, 0.14), '&:hover': { bgcolor: theme => alpha(theme.palette.warning.main, 0.22) } }}>
    {t('home_requests_waiting', { count: requests })}
  </Button>

  // Tinted in the open profile's colour (its avatar's), so each profile's Home is recognisable at a glance:
  // a soft wash rising from the bottom-left corner, fading out before the top right (the profile and
  // its tools stay on plain card), light enough that text keeps its contrast.
  const tint = PROFILE_COLORS[profileColor ?? 'blue']
  return <Paper data-tour="balance" component="section" aria-labelledby="home-balance-label" sx={{ position: 'relative', overflow: 'hidden', borderRadius: 4, bgcolor: 'background.paper',
    backgroundImage: theme => `radial-gradient(130% 160% at 0% 100%, ${alpha(tint, theme.palette.mode === 'dark' ? 0.26 : 0.18)} 0%, ${alpha(tint, theme.palette.mode === 'dark' ? 0.1 : 0.06)} 55%, ${alpha(tint, theme.palette.mode === 'dark' ? 0.05 : 0.03)} 100%)`, pt: { xs: 1.5, md: 2 }, px: { xs: 3, md: 4 }, pb: { xs: 3, md: 3.5 }, display: 'flex', flexDirection: 'column', gap: 3, containerType: 'inline-size', containerName: 'balance' }}>
    <Box aria-hidden sx={{ position: 'absolute', width: 320, height: 320, right: -110, top: -70, opacity: 0.06, pointerEvents: 'none', color: 'text.primary' }}><AppLogo color="currentColor" /></Box>
    <Box sx={{ position: 'relative', minWidth: 0 }}>
      {/* Header strip: what this is (and the eye), and which wallet; a hairline across the card below it. */}
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ minHeight: 40, pb: { xs: 1.5, md: 2 }, mb: { xs: 2.5, md: 3 }, mx: { xs: -3, md: -4 }, px: { xs: 3, md: 4 }, borderBottom: theme => `1px solid ${theme.tokens.hairline}` }}>
        <Typography id="home-balance-label" variant="body2" color="text.secondary" component="h2" aria-live="polite">{heading}</Typography>
        <Tooltip title={hidden ? t('home_show_balance') : t('home_hide_balance')}>
          <IconButton size="small" aria-label={t('home_hide_balance')} aria-pressed={hidden} onClick={() => setHidden(!hidden)} sx={{ color: 'text.secondary' }}>{hidden ? <EyeOffOutlineIcon sx={{ fontSize: 18 }} /> : <EyeOutlineIcon sx={{ fontSize: 18 }} />}</IconButton>
        </Tooltip>
        {/* Mainnet is the norm (the header says it too); only a test network is called out here. */}
        {chain !== 'main' && <Typography variant="caption" sx={{ ml: 1, color: 'warning.main', bgcolor: theme => alpha(theme.palette.warning.main, 0.12), fontWeight: 600, px: 1.25, py: 0.25, borderRadius: 5 }}>{chainNames[chain] || chain}</Typography>}
        {/* Which wallet this is: its avatar and name (a pencil: it leads to its settings, where it can be
            renamed), then past a hairline its identity key to copy. Where it's stored is said only
            when it isn't this computer (a backup server). */}
        <Stack direction="row" alignItems="center" gap={0.75} sx={{ ml: 'auto', minWidth: 0 }}>
          <ButtonBase component={RouterLink} to="/dashboard/wallet-settings" aria-label={`${profileName}. ${t('wallet_settings_title')}`}
            sx={{ ml: -1, px: 1, py: 0.5, gap: 1, borderRadius: 999, color: 'text.secondary', transition: 'background-color 120ms, color 120ms',
              '&:hover': { bgcolor: theme => theme.tokens.fillTertiary, color: 'text.primary' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing } }}>
            <Box sx={{ display: 'flex', flexShrink: 0 }}><WalletAvatar name={profileName} identityKey={identityKey} size={24} /></Box>
            <Typography variant="body2" sx={{ lineHeight: '24px', color: 'text.primary', fontWeight: 500 }}>{profileName}{remote ? ` · ${t('home_storage_remote')}` : ''}</Typography>
            <TryOutChip />
            <PencilOutlineIcon aria-hidden="true" sx={{ fontSize: 14, opacity: 0.7 }} />
          </ButtonBase>
          {identityKey && <>
            <Box aria-hidden="true" sx={{ width: '1px', height: 18, bgcolor: 'divider', mx: 0.25 }} />
            <CopyButton value={identityKey} label={t('cmd_identity_copy_key')} copiedMessage={t('home_identity_copied')} sx={{ color: 'text.secondary' }} />
          </>}
        </Stack>
      </Stack>
      {/* The figure and its money value, with Pay and Get paid on the same row, centred beside them. */}
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'flex-start', sm: 'center' }} columnGap={3} rowGap={2}>
        <Box sx={{ minWidth: 0 }}>
          {/* First load: the figure's shape in its place; a refresh keeps the last balance showing. */}
          {!showSpent && balance === null && loading
            ? <SkeletonRegion label={t('home_loading_balance')} sx={{ mb: 0.75, height: 56, display: 'flex', alignItems: 'center' }}><SkeletonBlock width={220} height={44} radius={10} /></SkeletonRegion>
            : <Tooltip title={showSpent ? t('home_show_available_balance') : t('home_show_total_spent')} placement="bottom-start" disableInteractive>
              <ButtonBase onClick={() => setShowSpent(value => !value)} aria-describedby="home-balance-label"
                sx={{ display: 'block', textAlign: 'start', mb: 0.75, mx: -1, px: 1, borderRadius: 2, transition: 'background-color 120ms',
                  '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing } }}>
                <Typography variant="display" component="span" sx={{ display: 'block', color: 'text.primary', fontVariantNumeric: 'tabular-nums', lineHeight: 1.05 }}>
                  {/* The total being added up: its shape, inside the button so focus stays on it. */}
                  {showSpent && total === null
                    ? <Box component="span" role="status" aria-label={t('home_loading_balance')} sx={{ display: 'flex', alignItems: 'center', height: '1.05em' }}><SkeletonBlock width={180} height={44} radius={10} /></Box>
                    : figure === null || figure === undefined
                    ? <Box component="span" sx={{ typography: 'h3', color: 'text.secondary' }}>{showSpent ? t('home_total_spent_unavailable') : t('home_balance_unavailable')}</Box>
                    : hidden
                      ? <Box component="span" role="img" aria-label={t('home_balance_hidden')} sx={{ letterSpacing: '0.08em' }}>••••••</Box>
                      : <AmountDisplay>{figure}</AmountDisplay>}
                </Typography>
                {/* What tapping does, for screen readers (the tooltip says it on hover). */}
                <Box component="span" sx={visuallyHidden}>{showSpent ? t('home_show_available_balance') : t('home_show_total_spent')}</Box>
              </ButtonBase>
            </Tooltip>}
          {/* Its money value (or sats, when amounts are in money), on mainnet; then what is still on its way. */}
          {showSpent && !hidden && chain === 'main' && typeof figure === 'number' && <Box sx={{ typography: 'body2', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>≈ <AmountDisplay counterpart>{figure}</AmountDisplay></Box>}
          {!showSpent && !hidden && balance !== null && (chain === 'main' || pendingIn > 0 || pendingOut > 0) && <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.5} rowGap={0.25} sx={{ typography: 'body2', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
            {chain === 'main' && <Box component="span">≈ <AmountDisplay counterpart>{balance}</AmountDisplay></Box>}
            {(pendingIn > 0 || pendingOut > 0) && <Box component={RouterLink} to="/dashboard/activity?filter=pending"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: theme => theme.tokens.warning, textDecoration: 'none', borderRadius: 1, '&:hover': { textDecoration: 'underline' } }}>
              <SyncOutlineIcon aria-hidden="true" sx={{ fontSize: 14 }} />
              {pendingIn > 0 && <span>{/* Sign and amount read together left to right, in every language. */}<bdi dir="ltr">+<AmountDisplay>{pendingIn}</AmountDisplay></bdi> {t('home_pending_in_word')}</span>}
              {pendingIn > 0 && pendingOut > 0 && <span aria-hidden="true">·</span>}
              {pendingOut > 0 && <span><bdi dir="ltr">−<AmountDisplay>{pendingOut}</AmountDisplay></bdi> {t('home_pending_out_word')}</span>}
            </Box>}
          </Stack>}
        </Box>
        <Stack data-tour="pay-get-paid" direction="row" alignItems="center" gap={1.25} flexWrap="wrap" sx={{ ml: { sm: 'auto' }, [WIDE]: { gap: 2, flexWrap: 'nowrap' } }}>
          {/* People to pay in one click (favourites, then people paid lately), like Revolut's quick transfer. */}
          {people.length > 0 && <Stack component="ul" direction="row" alignItems="center" aria-label={t('home_quick_people')} sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.75 }}>
            {people.map(person => <Box component="li" key={person.recipient}>
              <Tooltip title={t('contacts_pay_name', { name: person.name })}>
                <ButtonBase component={RouterLink} to={`/dashboard/payments?tab=send&to=${encodeURIComponent(person.recipient)}`} aria-label={t('contacts_pay_name', { name: person.name })}
                  sx={{ borderRadius: '50%', [WIDE]: { flexDirection: 'column', borderRadius: 2, px: 0.5, py: 0.5 }, transition: 'transform 120ms ease', '&:hover': { transform: 'translateY(-2px)' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
                  <SigilFace recipient={person.recipient} kind={person.kind} photo={person.photo} size={34} />
                  {/* Wide: the name under the face. */}
                  <Typography component="span" variant="caption" color="text.secondary" noWrap sx={{ display: 'none', maxWidth: 56, mt: 0.5, [WIDE]: { display: 'block' } }}>{person.name.split(' ')[0]}</Typography>
                </ButtonBase>
              </Tooltip>
            </Box>)}
          </Stack>}
          {/* Narrow: two buttons (and the requests count). */}
          <Stack direction="row" alignItems="center" gap={1.25} flexWrap="wrap" sx={NARROW_ONLY}>{empty ? [getPaid, pay] : [pay, getPaid]}{requestsChip}</Stack>
          {/* Wide: the action tiles; a line sets them apart from the faces. */}
          {people.length > 0 && <Box aria-hidden="true" sx={{ ...WIDE_ONLY, alignSelf: 'stretch', width: '1px', my: 1, bgcolor: 'divider' }} />}
          <Stack direction="row" gap={0.5} sx={WIDE_ONLY}>
            {(empty
              ? [<ActionTile key="get-paid" primary icon={<ArrowDownLeftIcon />} label={t('home_get_paid')} to="/dashboard/payments?tab=receive" badge={requests} badgeLabel={t('home_requests_waiting', { count: requests })} shortcut="mod+shift+N" />,
                 <ActionTile key="pay" icon={<ArrowUpRightIcon />} label={t('home_pay')} to="/dashboard/payments?tab=send" shortcut="mod+N" />]
              : [<ActionTile key="pay" primary icon={<ArrowUpRightIcon />} label={t('home_pay')} to="/dashboard/payments?tab=send" shortcut="mod+N" />,
                 <ActionTile key="get-paid" icon={<ArrowDownLeftIcon />} label={t('home_get_paid')} to="/dashboard/payments?tab=receive" badge={requests} badgeLabel={t('home_requests_waiting', { count: requests })} shortcut="mod+shift+N" />])}
            <ActionTile icon={<ScanOutlineIcon />} label={t('home_tile_scan')} to="/dashboard/payments?tab=send&scan=1" />
            {identityKey && <ActionTile icon={<LinkOutlineIcon />} label={t('home_tile_link')} onClick={() => void copyPaymentLink()} />}
          </Stack>
        </Stack>
      </Stack>
    </Box>
    {/* The last 30 days, across the whole card (home/BalanceHistoryChart.tsx); not while the balance is hidden. */}
    {!hidden && actions && balance !== null && <BalanceHistoryChart balance={balance} actions={actions} totalActions={totalActions} sx={{ minWidth: 0 }} />}
  </Paper>
}
