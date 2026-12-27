import { groupedIdentifier, isIdentifier } from '../../../components/sigil/identityDisplay'
/**
 * All app permissions: every grant every app holds, on one page, to review and take back
 * (after Rabby's approvals page and 1Password's Watchtower).
 *
 * Ordered by what people come here for:
 *   most often   see what apps can do, and take something back (Revoke, or several at once)
 *   now and then renew a grant that has expired, open one app's Manage access
 *
 * Rows come from the permissions manager's list methods for every app at once
 * (usePermissions.ts); the filters, groups and revoke batches are in permissionsModel.ts.
 * Revoking is a wallet transaction that can't be undone, so it is always confirmed first
 * (RevokeSheet). Renew appears only where the toolbox can renew: an expired grant, renewed
 * through the usual approval prompt.
 *
 * Keyboard: one Tab stop for the list (arrows move), Space or Enter ticks a row, Delete or
 * Backspace asks to revoke it, "/" searches, Shift+F10 opens a row's menu.
 */
import { useContext, useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Alert, Box, Button, Checkbox, FormControlLabel, IconButton, InputAdornment, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../../WalletContext'
import AppTile from '../../../components/AppTile'
import { pillTabs, tabCount } from '../../../components/pillTabs'
import { EmptyState } from '../../../components/art/EmptyState'
import { PermissionsArt } from '../../../components/art/PermissionsArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { EllipsisHorizontalIcon, RefreshIcon, SearchIcon, SettingsOutlineIcon, CheckmarkCircleOutlineIcon, TrashOutlineIcon } from '../../../components/icons'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { useAmountFormat } from '../../../components/permissions/hooks'
import { useRegistryInfo } from '../../../components/permissions/registry'
import { describeProtocolPrompt } from '../../../components/permissions/protocolPrompt'
import { toast } from '../../../utils/toast'
import { plainWalletError } from '../../../utils/walletErrors'
import { ROVING_LIST_SX, ROVING_ROW_SX, useRovingList } from '../useRovingList'
import { expandingSearchSx, useSearchField } from '../useSearchField'
import { RowMenu, useRowMenu } from '../RowMenu'
import { useWalletRefresh } from '../useWalletRefresh'
import LoadFailed from '../LoadFailed'
import RevokeSheet from './RevokeSheet'
import RecentRequests from '../../../components/permissions/RecentRequests'
import { DEVICE_GRANTS_CHANGED } from '../../../components/permissions/deviceGrants'
import { forgetRememberedApprovals } from '../Apps/disconnectApps'
import { usePermissions } from './usePermissions'
import {
  PERMISSION_FILTERS, appOf, appsRevoked, canRenew, countByFilter, expiryState, groupByApp, matchesFilter, matchesSearch, relativeWhen, revokePlan, planRevoke, summarize,
  type PermissionFilter, type PermissionRow,
} from './permissionsModel'

const abbreviate = (key: string) => key && isIdentifier(key) ? groupedIdentifier(key) : (key.length <= 13 ? key : `${key.slice(0, 8)}…${key.slice(-4)}`)
const isParty = (counterparty?: string) => !!counterparty && !['self', 'anyone', ''].includes(counterparty)

/** A basket's registry name, else its own. */
function BasketName({ id }: { id: string }) {
  const info = useRegistryInfo('basket', id)
  return <>{info?.name?.trim() || id}</>
}
/** A protocol's registry name (or "Payments (BRC-29)"), else its own. */
function ProtocolName({ id, level, label }: { id: string; level: number; label: string }) {
  const info = useRegistryInfo('protocol', id, level)
  return <>{info?.name?.trim() || label}</>
}
/** A certificate type's registry name, else a short form of its ID. */
function CertificateName({ id }: { id: string }) {
  const { t } = useTranslation()
  const info = useRegistryInfo('certificate', id)
  return <>{info?.name?.trim() || t('access_cert_type_id', { id: abbreviate(id) })}</>
}

export default function Permissions() {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const baseId = useId()
  const { managers, recentApps } = useContext(WalletContext)
  const amount = useAmountFormat()
  const { rows, loaded, error, partial, spent, reload, forget } = usePermissions()
  useWalletRefresh(reload)

  const [filter, setFilter] = useState<PermissionFilter>('all')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [revoking, setRevoking] = useState<PermissionRow[] | null>(null)
  const [renewing, setRenewing] = useState<Set<string>>(new Set())
  const menu = useRowMenu<PermissionRow>()
  // "Now" for expiry, fixed per load so the list doesn't shift while it's read.
  const now = useMemo(() => Date.now(), [rows]) // eslint-disable-line react-hooks/exhaustive-deps

  // Apps by bare domain: the name and icon the Apps page knows them by.
  const known = useMemo(() => {
    const map = new Map<string, { name?: string; icon?: string }>()
    for (const app of recentApps ?? []) if (app?.domain) map.set(appOf(app.domain), { name: app.name, icon: app.iconImageUrl })
    return map
  }, [recentApps])
  const nameOf = (app: string) => known.get(app)?.name || app
  const iconOf = (app: string) => known.get(app)?.icon

  // ---- Words -------------------------------------------------------------
  /** What the grant allows, in plain words: the row's first line. */
  const titleOf = (row: PermissionRow): string => {
    const token = row.token
    switch (row.kind) {
      case 'spending': return t('perm_group_spend', { amount: amount.text(Number(token.authorizedAmount) || 0) })
      case 'certificate': return token.certFields?.length ? t('perm_group_details', { fields: token.certFields.join(', ') }) : t('perm_group_certificates')
      case 'protocol': return describeProtocolPrompt(token.protocol || '', token.counterparty).protocolLabel !== (token.protocol || '') ? t('perms_payment_keys') : t('perm_group_protocols')
      default: return t('perm_group_baskets')
    }
  }
  /** Which protocol, basket or certificate, and with whom: the start of the second line. */
  const detailOf = (row: PermissionRow): ReactNode => {
    const token = row.token
    switch (row.kind) {
      case 'spending': {
        const used = spent[row.id]
        return used === undefined ? t('perms_monthly_limit') : t('perm_allowance_used', { spent: amount.text(used), limit: amount.text(Number(token.authorizedAmount) || 0) })
      }
      case 'certificate': return token.certType ? <CertificateName id={token.certType} /> : null
      case 'protocol': {
        const name = token.protocol || ''
        const label = describeProtocolPrompt(name, token.counterparty).protocolLabel
        return <>
          <ProtocolName id={name} level={Number(token.securityLevel) || 0} label={label} />
          {isParty(token.counterparty) ? ` · ${t('perms_with_party', { key: abbreviate(String(token.counterparty)) })}` : ''}
          {token.privileged ? ` · ${t('perms_privileged')}` : ''}
        </>
      }
      default: return token.basketName ? <BasketName id={token.basketName} /> : null
    }
  }
  const expiryOf = (row: PermissionRow): { text: string; warn: boolean } | null => {
    if (row.kind === 'spending') return null
    const state = expiryState(row.token.expiry, now)
    if (state.state === 'never') return { text: t('perms_never_expires'), warn: false }
    const when = relativeWhen(state.at, now, i18n.language)
    return state.state === 'expired' ? { text: t('perms_expired', { when }), warn: true } : { text: t('perms_expires', { when }), warn: state.state === 'soon' }
  }
  const describe = (row: PermissionRow): ReactNode => {
    const detail = detailOf(row)
    return <>{titleOf(row)}{detail ? <> · {detail}</> : null}</>
  }

  // ---- What's shown ------------------------------------------------------
  const counts = useMemo(() => countByFilter(rows, now), [rows, now])
  const summary = useMemo(() => summarize(rows, now), [rows, now])
  const shown = rows.filter(row => matchesFilter(row, filter, now) && matchesSearch(row, search, nameOf(row.app), titleOf(row)))
  const groups = groupByApp(shown, nameOf, i18n.language)
  const flat = groups.flatMap(group => group.rows)

  // Selection only holds rows that still exist.
  useEffect(() => {
    setSelected(current => {
      const ids = new Set(rows.map(row => row.id))
      const next = new Set([...current].filter(id => ids.has(id)))
      return next.size === current.size ? current : next
    })
  }, [rows])
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const selectedRows = rows.filter(row => selected.has(row.id))
  const shownSelected = flat.filter(row => selected.has(row.id)).length
  const toggleAllShown = () => setSelected(current => {
    const next = new Set(current)
    if (shownSelected === flat.length) flat.forEach(row => next.delete(row.id))
    else flat.forEach(row => next.add(row.id))
    return next
  })

  const roving = useRovingList(flat.length, { manageInner: true, onActivate: index => { const row = flat[index]; if (row) toggle(row.id) } })
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: () => roving.focusActive() })

  // ---- Actions -----------------------------------------------------------
  const confirmRevoke = async (chosen: PermissionRow[], onProgress: (finished: number, total: number) => void) => {
    const manager = managers.permissionsManager as any
    if (!manager) return
    const plan = planRevoke(chosen)
    const result = await revokePlan(manager, plan, onProgress)
    // Approvals this page can't list (kept on this computer, or "Until I lock") would still let
    // the app in: forget them for every app something was revoked for. It asks again next time.
    const apps = appsRevoked(plan, result.revoked)
    for (const app of apps) forgetRememberedApprovals(manager, app)
    if (apps.length) window.dispatchEvent(new Event(DEVICE_GRANTS_CHANGED))
    forget(result.revoked)
    setSelected(current => new Set([...current].filter(id => !result.revoked.has(id))))
    if (!result.failed.length) {
      toast.success(plan.total === 1 ? t('perms_revoked_one') : t('perms_revoked_many', { n: plan.total }))
    } else {
      const reason = result.error ? plainWalletError(String((result.error as Error)?.message ?? result.error)) : ''
      toast.error([t('perms_revoke_partial', { failed: result.failed.length, total: plan.total }), reason].filter(Boolean).join(' '))
    }
    setRevoking(null)
    void reload()
  }

  const renew = async (row: PermissionRow) => {
    const manager = managers.permissionsManager as any
    if (!manager || renewing.has(row.id)) return
    setRenewing(current => new Set(current).add(row.id))
    const token = row.token
    const reason = t('perms_renew_reason')
    try {
      if (row.kind === 'protocol') {
        await manager.ensureProtocolPermission({ originator: token.originator, privileged: !!token.privileged, protocolID: [Number(token.securityLevel) || 0, token.protocol], counterparty: token.counterparty || 'self', reason, seekPermission: true, usageType: 'generic' })
      } else if (row.kind === 'basket') {
        // No usage type: one the settings exempt would pass without asking, and without renewing.
        await manager.ensureBasketAccess({ originator: token.originator, basket: token.basketName, reason, seekPermission: true, usageType: undefined })
      } else if (row.kind === 'certificate') {
        await manager.ensureCertificateAccess({ originator: token.originator, privileged: !!token.privileged, verifier: token.verifier, certType: token.certType, fields: token.certFields ?? [], reason, seekPermission: true, usageType: undefined })
      } else return
      toast.success(t('perms_renewed'))
      void reload()
    } catch (problem) {
      const message = String((problem as Error)?.message ?? problem)
      if (/denied/i.test(message)) toast.info(t('perms_renew_declined'))
      else toast.error(plainWalletError(message))
    } finally {
      setRenewing(current => { const next = new Set(current); next.delete(row.id); return next })
    }
  }

  const manage = (app: string) => history.push(`/dashboard/manage-app/${encodeURIComponent(app)}`)

  usePageCommands('permissions', [
    { id: 'permissions.search', title: t('perms_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find', 'app'], perform: () => { searchField.inputRef.current?.focus() } },
    ...(selectedRows.length ? [{ id: 'permissions.revoke-selected', title: t('perms_revoke_selected'), section: 'page', icon: TrashOutlineIcon, keywords: ['remove', 'take back'], perform: () => setRevoking(selectedRows) } satisfies Command] : []),
    ...(summary.expiringSoon ? [{ id: 'permissions.expiring', title: t('perms_filter_expiring'), section: 'page', icon: RefreshIcon, keywords: ['expired', 'renew'], perform: () => setFilter('expiring') } satisfies Command] : []),
  ], [t, selectedRows.length, summary.expiringSoon])

  const rowKeyDown = (row: PermissionRow) => (event: KeyboardEvent<HTMLElement>) => {
    menu.rowProps(row).onKeyDown(event)
    if (event.defaultPrevented || event.target !== event.currentTarget) return
    if ((event.key === 'Delete' || event.key === 'Backspace') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault()
      setRevoking([row])
    }
  }

  const tabLabel = (filterId: PermissionFilter) => ({
    all: t('perms_filter_all'), spending: t('perms_filter_spending'), identity: t('perms_filter_identity'), data: t('perms_filter_data'), expiring: t('perms_filter_expiring'),
  })[filterId]
  const announcement = search.trim() && loaded ? t('perms_results', { n: shown.length }) : ''
  const pillSx = { borderRadius: 999, px: 1.5, color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillTertiary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fillSecondary } }

  let rowIndex = -1
  return <Box sx={{ maxWidth: 960 }}>
    <Box sx={{ mb: 3 }}>
      <Typography variant="h1">{t('perms_title')}</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>{t('perms_subtitle')}</Typography>
      {loaded && rows.length > 0 && <Typography variant="body2" sx={{ mt: 1.5, fontWeight: 500 }}>
        {t('perms_summary', { permissions: summary.permissions, apps: summary.apps })}
        {summary.expiringSoon > 0 && <Box component="span" sx={{ color: theme => theme.tokens.warning }}> · {t('perms_summary_soon', { n: summary.expiringSoon })}</Box>}
      </Typography>}
    </Box>

    {partial && <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => void reload()}>{t('try_again')}</Button>}>{t('perms_partial_load')}</Alert>}

    {(rows.length > 0 || !loaded) && !error && <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={2} rowGap={1.5} sx={{ mb: 2 }}>
      <Tabs value={filter} onChange={(_, next: PermissionFilter) => setFilter(next)} variant="scrollable" scrollButtons={false} aria-label={t('perms_filters')} sx={theme => pillTabs(theme)}>
        {PERMISSION_FILTERS.map(id => <Tab key={id} value={id} id={`${baseId}-tab-${id}`} aria-controls={`${baseId}-panel`}
          label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{tabLabel(id)}{loaded && <Box component="span" sx={tabCount}>{counts[id]}</Box>}</Box>} />)}
      </Tabs>
      <TextField size="small" type="search" placeholder={t('perms_search')} value={search} onChange={event => setSearch(event.target.value)} inputRef={searchField.inputRef}
        inputProps={{ ...searchField.inputProps, 'aria-label': t('perms_search') }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }}
        sx={expandingSearchSx(280)} />
    </Stack>}
    <Box role="status" sx={visuallyHidden}>{announcement}</Box>

    {/* Select all, and what to do with the selection. */}
    {loaded && flat.length > 0 && <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1, px: 1, minHeight: 40 }}>
      <FormControlLabel sx={{ mr: 'auto' }}
        control={<Checkbox size="small" checked={shownSelected > 0 && shownSelected === flat.length} indeterminate={shownSelected > 0 && shownSelected < flat.length} onChange={toggleAllShown} />}
        label={<Typography variant="body2" color="text.secondary">{selected.size ? t('perms_selected', { n: selected.size }) : t('perms_select_all')}</Typography>} />
      {selected.size > 0 && <>
        <Button size="small" onClick={() => setSelected(new Set())} sx={{ borderRadius: 999, px: 1.5 }}>{t('perms_clear_selection')}</Button>
        <Button size="small" variant="contained" color="error" disableElevation startIcon={<TrashOutlineIcon />} onClick={() => setRevoking(selectedRows)} sx={{ borderRadius: 999, px: 2, fontWeight: 600 }}>{t('perms_revoke_selected')}</Button>
      </>}
    </Stack>}

    <Paper id={`${baseId}-panel`} role={rows.length ? 'tabpanel' : undefined} aria-labelledby={rows.length ? `${baseId}-tab-${filter}` : undefined} sx={{ borderRadius: 4, overflow: 'hidden' }}>
      {!loaded ? <SkeletonRegion label={t('perms_loading')}><SkeletonList count={5} /></SkeletonRegion>
        : error ? <LoadFailed headingComponent="h2" title={t('perms_load_failed')} body={plainWalletError(String((error as Error)?.message ?? error))} onRetry={() => void reload()} />
        : !rows.length ? <EmptyState art={<PermissionsArt />} headingComponent="h2" title={t('perms_empty_title')} body={t('perms_empty_body')} action={{ label: t('apps_v2_discover_apps'), to: '/dashboard/apps' }} />
        : !flat.length && search.trim() ? <Box role="status"><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('perms_no_match')} body={t('perms_no_match_body')} action={{ label: t('apps_v2_clear_search'), onClick: () => setSearch('') }} /></Box>
        : !flat.length ? <EmptyState compact art={<PermissionsArt scale={0.8} />} headingComponent="h2" title={filter === 'expiring' ? t('perms_none_expiring') : t('perms_filter_empty')} action={{ label: t('perms_show_all'), onClick: () => setFilter('all') }} />
        : <Box {...roving.containerProps} sx={ROVING_LIST_SX}>{groups.map(group => {
          const headingId = `${baseId}-app-${group.app}`
          const name = nameOf(group.app)
          return <Box component="section" key={group.app} aria-labelledby={headingId} sx={{ '& + &': { borderTop: theme => `1px solid ${theme.tokens.hairline}` } }}>
            <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 2, pt: 2, pb: 1 }}>
              <AppTile name={name} icon={iconOf(group.app)} domain={group.app} size={32} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography id={headingId} component="h2" variant="subtitle2" noWrap>{name}</Typography>
                {name !== group.app && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{group.app}</Typography>}
              </Box>
              <Button size="small" component={RouterLink} to={`/dashboard/manage-app/${encodeURIComponent(group.app)}`} startIcon={<SettingsOutlineIcon />} aria-label={t('apps_v2_cmd_manage', { name })} sx={pillSx}>{t('apps_menu_manage')}</Button>
            </Stack>
            <Box role="list" aria-labelledby={headingId} sx={{ pb: 1 }}>
              {group.rows.map(row => {
                rowIndex += 1
                const index = rowIndex
                const title = titleOf(row)
                const expiry = expiryOf(row)
                const renewable = canRenew(row, now)
                const busy = renewing.has(row.id)
                const titleId = `${baseId}-row-${index}`
                const limit = Number(row.token.authorizedAmount) || 0
                const used = spent[row.id]
                const ratio = row.kind === 'spending' && used !== undefined && limit > 0 ? Math.min(1, used / limit) : null
                return <Box key={row.id} role="listitem" {...roving.itemProps(index)} onContextMenu={menu.rowProps(row).onContextMenu} onKeyDown={rowKeyDown(row)}
                  aria-labelledby={titleId} aria-describedby={`${titleId}-meta`} aria-keyshortcuts="Space Delete"
                  sx={{ display: 'flex', alignItems: 'center', gap: 1, pl: 1, pr: 1.5, py: 1, cursor: 'default', ...ROVING_ROW_SX }}>
                  <Checkbox checked={selected.has(row.id)} onChange={() => toggle(row.id)} inputProps={{ 'aria-label': t('perms_select_row', { what: title, app: name }) }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography id={titleId} variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</Typography>
                    <Typography id={`${titleId}-meta`} variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, overflowWrap: 'anywhere' }}>
                      {detailOf(row)}
                      {expiry && <>{detailOf(row) ? ' · ' : ''}<Box component="span" sx={{ color: expiry.warn ? theme => theme.tokens.warning : undefined, fontWeight: expiry.warn ? 600 : undefined }}>{expiry.text}</Box></>}
                    </Typography>
                    {ratio !== null && <Box aria-hidden="true" sx={{ mt: 0.75, height: 4, maxWidth: 220, borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, overflow: 'hidden' }}>
                      <Box sx={{ height: '100%', width: `${Math.round(ratio * 100)}%`, borderRadius: 999, bgcolor: theme => ratio >= 0.9 ? theme.tokens.warning : 'text.secondary' }} />
                    </Box>}
                  </Box>
                  {renewable && <Button size="small" startIcon={<RefreshIcon />} disabled={busy} onClick={() => void renew(row)} aria-label={t('perms_renew_for', { what: title, app: name })} sx={pillSx}>{busy ? t('perms_renewing') : t('perms_renew')}</Button>}
                  <Button size="small" color="error" onClick={() => setRevoking([row])} aria-label={t('perms_revoke_for', { what: title, app: name })} sx={{ borderRadius: 999, px: 1.5 }}>{t('perms_revoke')}</Button>
                  <Tooltip title={t('apps_more_actions')}>
                    <IconButton size="small" aria-label={t('apps_more_actions_for', { name: title })} aria-haspopup="menu" onClick={event => menu.openFrom(row, event.currentTarget)} sx={{ color: 'text.secondary' }}>
                      <EllipsisHorizontalIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              })}
            </Box>
          </Box>
        })}</Box>}
    </Paper>
    {loaded && rows.length > 0 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5, px: 1 }}>{t('perms_keys_hint')}</Typography>}

    {/* What apps asked for, and how each request was answered (components/permissions/requestLog.ts). */}
    <Box sx={{ mt: 5 }}>
      <RecentRequests nameOf={origin => nameOf(appOf(origin))} iconOf={origin => iconOf(appOf(origin))} headingComponent="h2" headingVariant="h4" />
    </Box>

    <RowMenu menu={menu} label={menu.opened ? titleOf(menu.opened.item) : ''} items={row => [
      { label: selected.has(row.id) ? t('perms_deselect') : t('perms_select'), icon: <CheckmarkCircleOutlineIcon fontSize="small" />, onClick: () => toggle(row.id) },
      ...(canRenew(row, now) ? [{ label: t('perms_renew'), icon: <RefreshIcon fontSize="small" />, onClick: () => void renew(row) }] : []),
      { label: t('apps_menu_manage'), icon: <SettingsOutlineIcon fontSize="small" />, onClick: () => manage(row.app) },
      { label: t('perms_revoke'), icon: <TrashOutlineIcon fontSize="small" />, onClick: () => setRevoking([row]) },
    ]} />
    <RevokeSheet rows={revoking} appName={nameOf} appIcon={iconOf} describe={describe} onClose={() => setRevoking(null)} onConfirm={confirmRevoke} onExited={() => roving.focusActive()} />
  </Box>
}
