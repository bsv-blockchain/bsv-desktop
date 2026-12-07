import { FC, ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Box, ButtonBase, InputAdornment, TextField, TextFieldProps, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { ExchangeRateContext } from '../AmountDisplay/ExchangeRateContextProvider'
import { SwapHorizontalOutlineIcon } from '../icons'
import { lessThanCent, tinyFiat } from '../AmountDisplay/amountFormatHelpers'

/**
 * The unit an amount input accepts, derived from the user's preferred currency
 * setting. Mirrors the semantics used by AmountDisplay so that what the user
 * reads and what the user types are always in the same denomination.
 */
export type AmountUnit =
  | { kind: 'sats' }
  | { kind: 'bsv' }
  | { kind: 'fiat'; code: 'USD' | 'EUR' | 'GBP' }

const SATS_PER_BSV = 1e8

const UNIT_SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', GBP: '£' }

/**
 * Resolves the user's preferred currency into a unit for amount entry, along
 * with the conversions between that unit and satoshis. Every amount input in
 * the app should go through this so a user who prefers sats never has to count
 * zeros in a BSV field (and vice versa).
 */
/** The unit for a Settings currency value: sats, BSV, or a money currency. */
export function unitForCurrency(rawCurrency: string): AmountUnit {
  const currency = String(rawCurrency || '').toUpperCase()
  if (/SAT/i.test(currency)) return { kind: 'sats' }
  if (currency === 'BSV' || /BITCOIN/i.test(currency)) return { kind: 'bsv' }
  if (currency === 'USD' || currency === 'EUR' || currency === 'GBP') return { kind: 'fiat', code: currency }
  // anything else -> sats (matches AmountDisplay behavior)
  return { kind: 'sats' }
}

/**
 * The other unit an amount can be typed in: money is swapped for sats, and sats or BSV for money
 * (US dollars, as AmountDisplay shows the money value when Settings names no currency).
 */
export function counterpartUnit(unit: AmountUnit): AmountUnit {
  return unit.kind === 'fiat' ? { kind: 'sats' } : { kind: 'fiat', code: 'USD' }
}

/**
 * @param override a unit to use instead of the Settings one (the amount field's swap).
 */
export const useAmountUnit = (override?: AmountUnit | null) => {
  const { settings } = useContext(WalletContext)
  const rates = useContext<any>(ExchangeRateContext)
  const { satoshisPerUSD, eurPerUSD, gbpPerUSD } = rates || {}

  const rawCurrency: string = String(
    (settings as any)?.currency ??
    (settings as any)?.fiatCurrency ??
    (settings as any)?.displayCurrency ??
    ''
  ).toUpperCase()

  const overrideKey = override ? `${override.kind}:${(override as any).code ?? ''}` : ''
  const unit: AmountUnit = useMemo(() => override ?? unitForCurrency(rawCurrency), [rawCurrency, overrideKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const unitLabel = unit.kind === 'sats' ? 'sats' : unit.kind === 'bsv' ? 'BSV' : unit.code
  const adornmentLabel =
    unit.kind === 'sats' ? 'sats'
      : unit.kind === 'bsv' ? 'BSV'
        : UNIT_SYMBOLS[unit.code] ?? unit.code

  const decimals = unit.kind === 'sats' ? 0 : unit.kind === 'bsv' ? 8 : 2
  const step = unit.kind === 'sats' ? 1 : unit.kind === 'bsv' ? 0.00000001 : 0.01
  const placeholder = unit.kind === 'sats' ? '0' : unit.kind === 'bsv' ? '0.00000000' : '0.00'

  const ratesReady =
    unit.kind !== 'fiat' ? true
      : unit.code === 'USD' ? !!satoshisPerUSD
        : unit.code === 'EUR' ? (!!satoshisPerUSD && !!eurPerUSD)
          : unit.code === 'GBP' ? (!!satoshisPerUSD && !!gbpPerUSD)
            : false

  /** satoshis -> the unit the user types in */
  const satsToInput = useCallback((sats: number): number => {
    if (!Number.isFinite(sats)) return NaN
    if (unit.kind === 'sats') return sats
    if (unit.kind === 'bsv') return sats / SATS_PER_BSV

    if (!satoshisPerUSD) return NaN
    const usd = sats / satoshisPerUSD
    if (unit.code === 'USD') return usd
    if (unit.code === 'EUR') return eurPerUSD ? usd * eurPerUSD : NaN
    if (unit.code === 'GBP') return gbpPerUSD ? usd * gbpPerUSD : NaN
    return NaN
  }, [unit, satoshisPerUSD, eurPerUSD, gbpPerUSD])

  /** the unit the user types in -> satoshis */
  const inputToSats = useCallback((amount: number): number => {
    if (!Number.isFinite(amount)) return NaN
    if (unit.kind === 'sats') return Math.round(amount)
    if (unit.kind === 'bsv') return Math.round(amount * SATS_PER_BSV)

    if (!satoshisPerUSD) return NaN
    let usd = amount
    if (unit.code === 'EUR') {
      if (!eurPerUSD) return NaN
      usd = amount / eurPerUSD
    } else if (unit.code === 'GBP') {
      if (!gbpPerUSD) return NaN
      usd = amount / gbpPerUSD
    }
    return Math.round(usd * satoshisPerUSD)
  }, [unit, satoshisPerUSD, eurPerUSD, gbpPerUSD])

  /** satoshis -> the string to seed the input field with */
  const formatForInput = useCallback((sats: number): string => {
    const value = satsToInput(sats)
    if (!Number.isFinite(value)) return ''
    if (unit.kind === 'sats') return String(Math.round(value))
    // Trim trailing zeros so 0.50000000 reads as 0.5
    return value.toFixed(decimals).replace(/\.?0+$/, '')
  }, [satsToInput, unit, decimals])

  /** satoshis -> a human-readable string in the preferred unit, e.g. for toasts */
  const formatWithUnit = useCallback((sats: number): string => {
    const value = satsToInput(sats)
    if (!Number.isFinite(value)) return '...'
    if (unit.kind === 'fiat') {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: unit.code }).format(value)
    }
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals }).format(value)} ${unitLabel}`
  }, [satsToInput, unit, decimals, unitLabel])

  return {
    unit,
    unitLabel,
    adornmentLabel,
    decimals,
    step,
    placeholder,
    ratesReady,
    satsToInput,
    inputToSats,
    formatForInput,
    formatWithUnit
  }
}

type AmountInputProps = Omit<TextFieldProps, 'value' | 'onChange' | 'type'> & {
  /** Current amount in satoshis, or null when the field is empty. */
  valueSats: number | null
  /** Called with the amount in satoshis, or null when the field is cleared. */
  onChangeSats: (satoshis: number | null) => void
  /** Show the unit as a start adornment instead of relying on the label. */
  showAdornment?: boolean
  /**
   * Offer a swap between the Settings unit and its counterpart (money ↔ sats) on the unit, and
   * show the amount in the other unit under the field. Needs the adornment. On by default.
   */
  swappable?: boolean
}

/** "≈ $1.23" / "≈ 2,500 sats": small money amounts keep three significant digits and under a cent reads "< $0.01", as AmountDisplay does. */
const approxText = (sats: number, unit: AmountUnit, value: number, unitLabel: string, decimals: number): string => {
  if (!Number.isFinite(value) || !Number.isFinite(sats)) return ''
  if (unit.kind === 'fiat') {
    if (tinyFiat(value)) return lessThanCent(value, undefined, unit.code)
    const small = value > 0 && value < 1
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: unit.code, ...(small ? { minimumSignificantDigits: 3, maximumSignificantDigits: 3 } : {}) }).format(value)
  }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: decimals }).format(value)} ${unitLabel}`
}

/**
 * A currency-aware amount field. The caller always deals in satoshis; the user types in the unit
 * picked in Settings, or (with the swap on the unit) its counterpart: money ↔ sats.
 */
export const AmountInput: FC<AmountInputProps> = ({
  valueSats,
  onChangeSats,
  showAdornment = true,
  swappable = true,
  placeholder,
  inputProps,
  InputProps,
  helperText,
  sx,
  disabled,
  ...rest
}) => {
  const { t } = useTranslation()
  const preferred = useAmountUnit()
  const otherUnit = useMemo(() => counterpartUnit(preferred.unit), [preferred.unit])
  const other = useAmountUnit(otherUnit)
  // Swapping to money needs a rate; swapping to sats always works (even while money waits for one).
  const canSwap = swappable && showAdornment && (other.unit.kind !== 'fiat' || other.ratesReady)
  const [swapped, setSwapped] = useState(false)
  const typingOther = swapped && canSwap
  const active = typingOther ? other : preferred
  const shadow = canSwap ? (typingOther ? preferred : other) : null
  const {
    unit, adornmentLabel, step, placeholder: unitPlaceholder,
    ratesReady, formatForInput, inputToSats
  } = active

  // A fiat field is unusable until the exchange rate lands.
  const awaitingRates = unit.kind === 'fiat' && !ratesReady

  // The raw text the user is editing. Kept separate from valueSats so partial
  // input ('0.', '') survives round-tripping through satoshis.
  const [text, setText] = useState(() => (valueSats === null ? '' : formatForInput(valueSats)))
  const lastEmitted = useRef<number | null>(valueSats)
  /** Said once the unit changes, for screen readers ("Now typing in sats"). */
  const [unitNews, setUnitNews] = useState('')

  // Re-seed the field when the amount changes from outside, or when the user
  // switches their preferred currency mid-edit.
  useEffect(() => {
    if (valueSats === lastEmitted.current) return
    setText(valueSats === null ? '' : formatForInput(valueSats))
    lastEmitted.current = valueSats
  }, [valueSats, formatForInput])

  useEffect(() => {
    if (valueSats === null) return
    setText(formatForInput(valueSats))
    // Only on unit change (Settings or the swap) — valueSats is handled by the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit.kind, (unit as any).code])

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value
    setText(raw)
    if (raw.trim() === '') {
      lastEmitted.current = null
      onChangeSats(null)
      return
    }
    const parsed = parseFloat(raw)
    const sats = Number.isFinite(parsed) ? inputToSats(parsed) : NaN
    const next = Number.isFinite(sats) ? sats : null
    lastEmitted.current = next
    onChangeSats(next)
  }

  const swap = () => {
    if (!canSwap) return
    const next = typingOther ? preferred : other
    setSwapped(!typingOther)
    setUnitNews(t('payy_amount_now_in', { unit: next.unitLabel }))
  }

  const approx = shadow && valueSats !== null ? approxText(valueSats, shadow.unit, shadow.satsToInput(valueSats), shadow.unitLabel, shadow.decimals) : ''
  // The other value sits under the field, announced politely as it changes.
  const shownHelper: ReactNode = shadow
    ? <><Box component="span" aria-live="polite" sx={{ fontVariantNumeric: 'tabular-nums' }}>{approx ? t('payy_amount_about', { amount: approx }) : ''}</Box>{approx && helperText ? ' · ' : ''}{helperText}</>
    : helperText

  // The unit (sats or money) sits outside the field, to its right, on the field's line: a button
  // that swaps what you type in when there are rates, otherwise a plain label. Max and any other
  // controls the caller passes stay inside the field.
  const small = (rest as { size?: string }).size === 'small'
  // As tall as the field's box (not its helper line), whatever size the caller gives the field; a fixed
  // width, so swapping between sats and money doesn't shift the field.
  const fieldRef = useRef<HTMLDivElement>(null)
  const [boxHeight, setBoxHeight] = useState<number | null>(null)
  useEffect(() => {
    const box = fieldRef.current?.querySelector('.MuiInputBase-root')
    if (!box || typeof ResizeObserver === 'undefined') return
    const measure = () => setBoxHeight(Math.round(box.getBoundingClientRect().height) || null)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const swapHintId = useId()
  const unitSx = (theme: any) => ({ flexShrink: 0, height: boxHeight ?? (small ? 40 : 52), width: small ? 84 : 96, justifyContent: 'center', px: 1, gap: 0.75, whiteSpace: 'nowrap', overflow: 'hidden', borderRadius: '10px', typography: 'body1', fontWeight: 500, color: 'text.primary',
    bgcolor: theme.tokens?.fillTertiary })
  const unitControl = !showAdornment ? null : canSwap
    ? <>
      {/* Named by what it shows (the unit), so a spoken "click sats" finds it (WCAG 2.5.3); what it does is its description. */}
      <ButtonBase onClick={swap} disabled={disabled} aria-describedby={swapHintId} title={t('payy_amount_swap', { unit: (typingOther ? preferred : other).unitLabel })}
        sx={theme => ({ ...unitSx(theme), '&:hover': { bgcolor: (theme as any).tokens?.fillSecondary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: (theme as any).tokens?.focusRing, outlineOffset: 2 }, '&.Mui-disabled': { opacity: 0.6 } })}>
        <span>{adornmentLabel}</span>
        <SwapHorizontalOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: 'text.secondary' }} />
      </ButtonBase>
      <Box component="span" id={swapHintId} sx={visuallyHidden}>{t('payy_amount_swap', { unit: (typingOther ? preferred : other).unitLabel })}</Box>
      <Box component="span" role="status" sx={visuallyHidden}>{unitNews}</Box>
    </>
    : <Box sx={theme => ({ ...unitSx(theme), display: 'inline-flex', alignItems: 'center', color: 'text.secondary' }) as any}>{adornmentLabel}</Box>

  const field = (
    <TextField
      {...rest}
      ref={fieldRef}
      value={text}
      onChange={handleChange}
      type="number"
      disabled={disabled || awaitingRates}
      placeholder={placeholder ?? unitPlaceholder}
      helperText={shownHelper}
      inputProps={{ min: 0, step, ...inputProps }}
      InputProps={InputProps}
      sx={{
        '& input': { fontVariantNumeric: 'tabular-nums' },
        // The resting label (the watermark before anything is typed) centred on the field's box, which can be
        // taller than MUI's default when the caller enlarges the number.
        ...(boxHeight ? { '& .MuiInputLabel-root:not(.MuiInputLabel-shrink)': { transform: `translate(14px, calc(${boxHeight / 2}px - 50%))` } } : {}),
        '& input[type=number]': { MozAppearance: 'textfield' },
        '& input[type=number]::-webkit-outer-spin-button': { WebkitAppearance: 'none', margin: 0 },
        '& input[type=number]::-webkit-inner-spin-button': { WebkitAppearance: 'none', margin: 0 },
        ...(unitControl ? { flex: 1, minWidth: 0 } : {}),
        ...sx
      }}
    />
  )
  if (!unitControl) return field
  return <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, width: (rest as { fullWidth?: boolean }).fullWidth ? '100%' : undefined }}>{field}{unitControl}</Box>
}

export default AmountInput
