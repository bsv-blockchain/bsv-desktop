import { useEffect, useRef, useState } from 'react'
import { visuallyHidden } from '@mui/utils'
import { Link as RouterLink } from 'react-router-dom'
import { Box, Button, ButtonBase, IconButton, Paper, Stack, Tooltip, Typography, alpha } from '@mui/material'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../../../components/AmountDisplay'
import AppLogo from '../../../components/AppLogo'
import WalletAvatar from '../../../components/WalletAvatar'
import { SkeletonBlock, SkeletonRegion } from '../../../components/Skeleton'
import { ShortcutTooltip } from '../../../components/shell/Kbd'
import { ArrowDownIcon, ArrowUpIcon, EyeOffOutlineIcon, EyeOutlineIcon, PencilOutlineIcon, SyncOutlineIcon } from '../../../components/icons'
import SigilFace from '../../../components/sigil/SigilFace'
import CopyButton from '../../../components/CopyButton'
import TryOutChip from '../../../components/tryout/TryOutChip'
import { HIDE_BALANCE_CHANGED_EVENT, readHideBalance, writeHideBalance } from './homeState'
import BalanceHistoryChart from './BalanceHistoryChart'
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
  const { t } = useTranslation()
  const [hidden, setHidden] = useHideBalance()
  const empty = balance === 0
  const pay = <ShortcutTooltip key="pay" shortcut="mod+N"><Button variant={empty ? 'outlined' : 'contained'} component={RouterLink} to="/dashboard/payments?tab=send" startIcon={<ArrowUpIcon />} sx={{ minWidth: 124 }}>{t('home_pay')}</Button></ShortcutTooltip>
  const getPaid = <ShortcutTooltip key="get-paid" shortcut="mod+shift+N"><Button variant={empty ? 'contained' : 'outlined'} component={RouterLink} to="/dashboard/payments?tab=receive" startIcon={<ArrowDownIcon />} sx={{ minWidth: 124 }}>{t('home_get_paid')}</Button></ShortcutTooltip>
  // Requests waiting for an answer: a small count that leads to them.
  const requestsChip = requests > 0 && <Button key="requests" component={RouterLink} to="/dashboard/payments?tab=receive" size="small" sx={{ borderRadius: 999, px: 1.25, py: 0.25, minWidth: 0, color: 'text.primary', fontWeight: 600, bgcolor: theme => alpha(theme.palette.warning.main, 0.14), '&:hover': { bgcolor: theme => alpha(theme.palette.warning.main, 0.22) } }}>
    {t('home_requests_waiting', { count: requests })}
  </Button>

  return <Paper data-tour="balance" component="section" aria-labelledby="home-balance-label" sx={{ position: 'relative', overflow: 'hidden', borderRadius: 4, bgcolor: 'background.paper', p: { xs: 3, md: 4 }, display: 'flex', flexDirection: { xs: 'column', md: 'row' }, flexWrap: { md: 'wrap' }, alignItems: { md: 'flex-end' }, justifyContent: 'space-between', gap: 3 }}>
    <Box aria-hidden sx={{ position: 'absolute', width: 320, height: 320, right: -110, top: -70, opacity: 0.06, pointerEvents: 'none', color: 'text.primary' }}><AppLogo color="currentColor" /></Box>
    <Box sx={{ position: 'relative', minWidth: 0, flex: { md: '1 1 0' } }}>
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ minHeight: 32 }}>
        <Typography id="home-balance-label" variant="body2" color="text.secondary" component="h2">{t('home_available_balance')}</Typography>
        <Tooltip title={hidden ? t('home_show_balance') : t('home_hide_balance')}>
          <IconButton size="small" aria-label={t('home_hide_balance')} aria-pressed={hidden} onClick={() => setHidden(!hidden)} sx={{ color: 'text.secondary' }}>{hidden ? <EyeOffOutlineIcon sx={{ fontSize: 18 }} /> : <EyeOutlineIcon sx={{ fontSize: 18 }} />}</IconButton>
        </Tooltip>
        {/* Mainnet is the norm (the header says it too); only a test network is called out here. */}
        {chain !== 'main' && <Typography variant="caption" sx={{ ml: 1, color: 'warning.main', bgcolor: theme => alpha(theme.palette.warning.main, 0.12), fontWeight: 600, px: 1.25, py: 0.25, borderRadius: 5 }}>{chainNames[chain] || chain}</Typography>}
      </Stack>
      {/* First load: the figure's shape in its place; a refresh keeps the last balance showing. */}
      {balance === null && loading
        ? <SkeletonRegion label={t('home_loading_balance')} sx={{ mt: 1, mb: 0.5, height: 56, display: 'flex', alignItems: 'center' }}><SkeletonBlock width={220} height={44} radius={10} /></SkeletonRegion>
        : <Typography variant="display" component="p" sx={{ mt: 1, mb: 0.5, color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>
          {balance === null
            ? <Box component="span" sx={{ typography: 'h3', color: 'text.secondary' }}>{t('home_balance_unavailable')}</Box>
            : hidden
              ? <Box component="span" role="img" aria-label={t('home_balance_hidden')} sx={{ letterSpacing: '0.08em' }}>••••••</Box>
              : <AmountDisplay>{balance}</AmountDisplay>}
        </Typography>}
      {/* Its money value (or sats, when amounts are in money), on mainnet; then what is still on its way. */}
      {!hidden && balance !== null && (chain === 'main' || pendingIn > 0 || pendingOut > 0) && <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.5} rowGap={0.25} sx={{ typography: 'body2', color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
        {chain === 'main' && <Box component="span">≈ <AmountDisplay counterpart>{balance}</AmountDisplay></Box>}
        {(pendingIn > 0 || pendingOut > 0) && <Box component={RouterLink} to="/dashboard/activity?filter=pending"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: theme => theme.tokens.warning, textDecoration: 'none', borderRadius: 1, '&:hover': { textDecoration: 'underline' } }}>
          <SyncOutlineIcon aria-hidden="true" sx={{ fontSize: 14 }} />
          {pendingIn > 0 && <span>+<AmountDisplay>{pendingIn}</AmountDisplay> {t('home_pending_in_word')}</span>}
          {pendingIn > 0 && pendingOut > 0 && <span aria-hidden="true">·</span>}
          {pendingOut > 0 && <span>−<AmountDisplay>{pendingOut}</AmountDisplay> {t('home_pending_out_word')}</span>}
        </Box>}
      </Stack>}
      {/* Which wallet this is: its avatar and name (a pencil: it leads to its settings, where it can be
          renamed), then past a hairline its identity key to copy. Where it's stored is said only
          when it isn't this computer (a backup server). */}
      <Stack direction="row" alignItems="center" gap={0.75} sx={{ mt: 2 }}>
        <ButtonBase component={RouterLink} to="/dashboard/wallet-settings" aria-label={`${profileName}. ${t('wallet_settings_title')}`}
          sx={{ ml: -1, px: 1, py: 0.5, gap: 1, borderRadius: 999, color: 'text.secondary', transition: 'background-color 120ms, color 120ms',
            '&:hover': { bgcolor: theme => theme.tokens.fillTertiary, color: 'text.primary' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing } }}>
          <Box sx={{ display: 'flex', flexShrink: 0 }}><WalletAvatar name={profileName} identityKey={identityKey} size={22} /></Box>
          <Typography variant="body2" sx={{ lineHeight: '22px', color: 'inherit' }}>{profileName}{remote ? ` · ${t('home_storage_remote')}` : ''}</Typography>
          <TryOutChip />
          <PencilOutlineIcon aria-hidden="true" sx={{ fontSize: 14, opacity: 0.7 }} />
        </ButtonBase>
        {identityKey && <>
          <Box aria-hidden="true" sx={{ width: '1px', height: 18, bgcolor: 'divider' }} />
          <CopyButton value={identityKey} label={t('cmd_identity_copy_key')} copiedMessage={t('home_identity_copied')} sx={{ color: 'text.secondary' }} />
        </>}
      </Stack>
      {empty && !hidden && <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, textWrap: 'balance' }}>{t('home_empty_hint')}</Typography>}
    </Box>
    <Stack alignItems={{ xs: 'flex-start', md: 'flex-end' }} gap={1.5} sx={{ position: 'relative', flexShrink: 0 }}>
      {/* People to pay in one click (favourites, then people paid lately), like Revolut's quick transfer. */}
      {people.length > 0 && <Stack component="ul" direction="row" aria-label={t('home_quick_people')} sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.75 }}>
        {people.map(person => <Box component="li" key={person.recipient}>
          <Tooltip title={t('contacts_pay_name', { name: person.name })}>
            <ButtonBase component={RouterLink} to={`/dashboard/payments?tab=send&to=${encodeURIComponent(person.recipient)}`} aria-label={t('contacts_pay_name', { name: person.name })}
              sx={{ borderRadius: '50%', transition: 'transform 120ms ease', '&:hover': { transform: 'translateY(-2px)' }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>
              <SigilFace recipient={person.recipient} kind={person.kind} photo={person.photo} size={34} />
            </ButtonBase>
          </Tooltip>
        </Box>)}
      </Stack>}
      <Stack data-tour="pay-get-paid" direction="row" alignItems="center" gap={1.25} flexWrap="wrap">{empty ? [getPaid, pay] : [pay, getPaid]}{requestsChip}</Stack>
    </Stack>
    {/* The last 30 days, across the whole card (home/BalanceHistoryChart.tsx); not while the balance is hidden. */}
    {!hidden && actions && balance !== null && <BalanceHistoryChart balance={balance} actions={actions} totalActions={totalActions} sx={{ flexBasis: { md: '100%' }, minWidth: 0 }} />}
  </Paper>
}
