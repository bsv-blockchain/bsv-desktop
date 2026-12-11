/**
 * "Pay automatically" for one app (BSV Browser mobile's per-site choice in Connections): Default
 * (the wallet-wide choice in Settings), Always ask, or up to 100 / 1,000 / 10,000 sats per payment.
 * Below it, "Auto-paid in the last 24 hours" when the app was paid that way. The cooldown and the
 * daily cap still apply on top, so an app's choice can never raise the total.
 *
 * Shown on the app's Manage access page (Spending tab). useAutoPaidLast24h gives AppsHub the
 * same 24-hour total for its rows.
 */
import { useCallback, useContext, useEffect, useId, useState } from 'react'
import { Box, MenuItem, Select, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../WalletContext'
import { useAmountFormat } from '../permissions/hooks'
import { useSatsLabel } from './useSatsLabel'
import { AUTO_PAY_CHANGED_EVENT, AUTO_PAY_SITE_PRESETS } from '../../services/autoPay/autoPaySettings'
import { autoPaidLast24h, readSiteLimitNow, readThresholdNow, writeSiteLimitNow } from '../../services/autoPay/autoPayStore'

const DEFAULT = 'default'

/** Re-reads whenever auto-pay changes (a setting, or a payment that went out on its own). */
function useAutoPayVersion (): number {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const bump = () => setVersion(v => v + 1)
    window.addEventListener(AUTO_PAY_CHANGED_EVENT, bump)
    return () => window.removeEventListener(AUTO_PAY_CHANGED_EVENT, bump)
  }, [])
  return version
}

/** Sats auto-paid to an app in the last 24 hours, kept current. */
export function useAutoPaidLast24h (): (originator: string | undefined) => number {
  const { activeProfile } = useContext(WalletContext)
  const version = useAutoPayVersion()
  const identityKey = activeProfile?.identityKey
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((originator: string | undefined) => autoPaidLast24h(identityKey, originator), [identityKey, version])
}

export default function AutoPaySiteControl ({ originator }: { originator: string }) {
  const { t } = useTranslation()
  const { activeProfile } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey
  const version = useAutoPayVersion()
  const sats = useSatsLabel()
  const amounts = useAmountFormat()
  const paidOf = useAutoPaidLast24h()
  const id = useId()
  const labelId = `${id}-label`
  const hintId = `${id}-hint`
  const paidId = `${id}-paid`

  const [limit, setLimit] = useState<number | undefined>(() => readSiteLimitNow(identityKey, originator))
  const [global, setGlobal] = useState(() => readThresholdNow(identityKey))
  useEffect(() => {
    setLimit(readSiteLimitNow(identityKey, originator))
    setGlobal(readThresholdNow(identityKey))
  }, [identityKey, originator, version])

  if (!identityKey) return null

  // A limit kept outside the presets (an older build) stays visible and selected.
  const presets = [...AUTO_PAY_SITE_PRESETS]
  if (limit !== undefined && limit > 0 && !presets.includes(limit)) presets.push(limit)
  presets.sort((a, b) => a - b)
  const value = limit === undefined ? DEFAULT : String(limit)
  const choose = (key: string) => {
    const next = key === DEFAULT ? undefined : Number(key)
    writeSiteLimitNow(identityKey, originator, next)
    setLimit(next)
  }
  const paid = paidOf(originator)

  return <Box component="section" aria-labelledby={labelId} sx={{ mb: 3, maxWidth: '68ch' }}>
    <Typography id={labelId} variant="subtitle2" component="h2">{t('autopay_site_label')}</Typography>
    <Typography id={hintId} variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25, mb: 1 }}>{t('autopay_site_hint')}</Typography>
    <Select size="small" value={value} onChange={event => choose(String(event.target.value))}
      inputProps={{ 'aria-labelledby': labelId }}
      SelectDisplayProps={{ 'aria-labelledby': labelId, 'aria-describedby': paid > 0 ? `${hintId} ${paidId}` : hintId } as any}
      sx={{ minWidth: 240 }}>
      <MenuItem value={DEFAULT}>{global > 0 ? t('autopay_default', { amount: sats(global) }) : t('autopay_default_off')}</MenuItem>
      <MenuItem value="0">{t('autopay_always_ask')}</MenuItem>
      {presets.map(preset => <MenuItem key={preset} value={String(preset)}>{t('autopay_up_to', { amount: sats(preset) })}</MenuItem>)}
    </Select>
    {paid > 0 && <Typography id={paidId} variant="body2" color="text.secondary" sx={{ mt: 1, fontVariantNumeric: 'tabular-nums' }}>{t('autopay_paid_24h', { amount: amounts.text(paid) })}</Typography>}
  </Box>
}
