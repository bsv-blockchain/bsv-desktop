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
import { Box, Button, InputAdornment, MenuItem, Select, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../WalletContext'
import { amountPaste } from '../AmountInput'
import { useAmountFormat } from '../permissions/hooks'
import { useSatsLabel } from './useSatsLabel'
import { AUTO_PAY_CHANGED_EVENT, AUTO_PAY_SITE_MAX_SATS, AUTO_PAY_SITE_PRESETS } from '../../services/autoPay/autoPaySettings'
import { autoPaidLast24h, readSiteLimitNow, readThresholdNow, writeSiteLimitNow } from '../../services/autoPay/autoPayStore'

const CUSTOM = 'custom'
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

  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  useEffect(() => { setOpen(false); setCustom('') }, [identityKey, originator])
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
  // The list's own amount field: any whole number of sats up to the wallet-wide maximum.
  const customSats = /^\d+$/.test(custom) ? Number(custom) : NaN
  const customOk = Number.isSafeInteger(customSats) && customSats >= 1 && customSats <= AUTO_PAY_SITE_MAX_SATS
  const saveCustom = () => { if (!customOk) return; choose(String(customSats)); setCustom(''); setOpen(false) }
  // Each choice in words, and (when it has an amount) what that is in money.
  const options = [
    { key: DEFAULT, label: global > 0 ? t('autopay_default', { amount: sats(global) }) : t('autopay_default_off'), money: global > 0 ? amounts.fiatValue(global) : '' },
    { key: '0', label: t('autopay_always_ask'), money: '' },
    ...presets.map(preset => ({ key: String(preset), label: t('autopay_up_to', { amount: sats(preset) }), money: amounts.fiatValue(preset) })),
  ]

  // One card, as the app's settings rows: what it is on the left (and what it paid lately), the choice
  // on the right; on narrow windows the choice goes under the words, full width.
  return <Box component="section" aria-labelledby={labelId}
    sx={{ mb: 3, p: { xs: 2, sm: 2.5 }, borderRadius: 4, bgcolor: 'background.paper', display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' }, gap: 2 }}>
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography id={labelId} variant="subtitle2" component="h2">{t('autopay_site_label')}</Typography>
      <Typography id={hintId} variant="body2" color="text.secondary" component="p" sx={{ mt: 0.25, maxWidth: '60ch', textWrap: 'pretty' }}>{t('autopay_site_hint')}</Typography>
      {paid > 0 && <Typography id={paidId} component="p" variant="caption" sx={{ display: 'inline-block', mt: 1, px: 1.25, py: 0.25, borderRadius: 999, fontWeight: 600, fontVariantNumeric: 'tabular-nums', bgcolor: theme => theme.tokens.fillSecondary }}>
        {t('autopay_paid_24h', { amount: amounts.text(paid) })}
      </Typography>}
    </Box>
    <Select size="small" value={value} onChange={event => { if (event.target.value !== CUSTOM) choose(String(event.target.value)) }}
      open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
      inputProps={{ 'aria-labelledby': labelId }}
      SelectDisplayProps={{ 'aria-labelledby': labelId, 'aria-describedby': paid > 0 ? `${hintId} ${paidId}` : hintId } as any}
      // Closed: the choice, then its money value after a dot.
      renderValue={key => { const option = options.find(o => o.key === key); return option ? <>{option.label}{option.money && <Box component="span" sx={{ color: 'text.secondary' }}>{` · ${option.money}`}</Box>}</> : '' }}
      sx={{ flexShrink: 0, minWidth: { sm: 260 }, width: { xs: '100%', sm: 'auto' } }}>
      {/* Open: each choice with its money value at the end, in grey. */}
      {options.map(option => <MenuItem key={option.key} value={option.key} sx={{ justifyContent: 'space-between' }}>
        <span>{option.label}</span>
        {option.money && <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums', ml: 3 }}>{option.money}</Box>}
      </MenuItem>)}
      {/* Any other amount, typed here: the field keeps its keys (no jumping between choices as you type). */}
      <Box component="li" role="none" sx={{ listStyle: 'none', px: 1, pt: 1, pb: 0.5, mt: 0.5, borderTop: theme => `1px solid ${theme.tokens.hairline}` }}
        onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        <Box sx={{ display: 'flex' }}>
          <TextField size="small" value={custom} onChange={event => setCustom(event.target.value)}
            onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); saveCustom() } }}
            placeholder={t('autopay_custom_label')} inputProps={{ onPaste: amountPaste(setCustom), inputMode: 'numeric', 'aria-label': t('autopay_custom_label') }}
            error={!!custom && !customOk} helperText={custom && !customOk ? customSats > AUTO_PAY_SITE_MAX_SATS ? t('autopay_custom_max', { max: sats(AUTO_PAY_SITE_MAX_SATS) }) : t('fees_invalid') : undefined}
            InputProps={{ endAdornment: <InputAdornment position="end">sats</InputAdornment> }}
            sx={{ flex: 1, '& .MuiOutlinedInput-root': { borderTopRightRadius: 0, borderBottomRightRadius: 0 }, '& .MuiOutlinedInput-notchedOutline': { borderTopRightRadius: 0, borderBottomRightRadius: 0 } }} />
          <Button variant="contained" disableElevation onClick={saveCustom} disabled={!customOk}
            sx={{ borderRadius: '0 10px 10px 0', px: 2, fontWeight: 600, alignSelf: 'flex-start', minHeight: 52 }}>{t('autopay_custom_set')}</Button>
        </Box>
      </Box>
    </Select>
  </Box>
}
