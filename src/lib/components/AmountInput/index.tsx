import { FC, ReactNode, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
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

// A single-line input can drop CR/LF on paste and join two amounts into one.
// Keep a visible separator so the normal invalid-entry feedback applies.
export function amountPaste (edit: (value: string) => void) {
  return (event: React.ClipboardEvent<HTMLInputElement>) => {
    const raw = event.clipboardData.getData('text/plain')
    if (!/[\r\n]/.test(raw)) return
    event.preventDefault()
    const { value, selectionStart, selectionEnd } = event.currentTarget
    edit(value.slice(0, selectionStart ?? 0) + raw.replace(/\r\n?|\n/g, ' ') + value.slice(selectionEnd ?? value.length))
  }
}

// Floor a monthly cap only after exact decimal multiplication. Floating point
// would turn 0.29 × 100 into 28.999… and rounding up could exceed the cap.
function fiatCapSats (whole: string, fraction: string, rate: number) {
  const cents = BigInt(whole + fraction.padEnd(2, '0'))
  const [mantissa, exponent = '0'] = String(rate).split('e')
  const [integer, decimal = ''] = mantissa.split('.')
  const product = cents * BigInt(integer + decimal)
  const scale = 2 + decimal.length - Number(exponent)
  return Number(scale >= 0 ? product / 10n ** BigInt(scale) : product * 10n ** BigInt(-scale))
}

// Validate the whole string before converting. Number inputs discard punctuation on
// some platforms, so validating their already-normalized value is too late.
export function parseAmountSats(raw: string, unit: AmountUnit, satsPerUnit: number, mode: 'payment' | 'limit' = 'payment'): number | null {
  const pattern = unit.kind === 'sats' ? /^\d+$/ : unit.kind === 'bsv' ? /^\d+(?:\.\d{1,8})?$/ : /^\d+(?:\.\d{1,2})?$/
  if (!pattern.test(raw) || !Number.isFinite(satsPerUnit) || satsPerUnit <= 0) return null
  const [whole, fraction = ''] = raw.split('.')
  const sats = unit.kind === 'sats' ? Number(raw)
    : unit.kind === 'bsv' ? Number(whole) * SATS_PER_BSV + Number(fraction.padEnd(8, '0'))
      : mode === 'limit' ? fiatCapSats(whole, fraction, satsPerUnit) : Math.round(Number(raw) * satsPerUnit)
  return Number.isSafeInteger(sats) && sats > 0 && sats <= 21_000_000 * SATS_PER_BSV ? sats : null
}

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
  const placeholder = unit.kind === 'sats' ? '0' : unit.kind === 'bsv' ? '0.00000000' : '0.00'

  const exchange = unit.kind !== 'fiat' || unit.code === 'USD' ? 1 : unit.code === 'EUR' ? eurPerUSD : gbpPerUSD
  const satsPerUnit = unit.kind === 'sats' ? 1 : unit.kind === 'bsv' ? SATS_PER_BSV
    : Number.isFinite(satoshisPerUSD) && Number.isFinite(exchange) && exchange > 0 ? satoshisPerUSD / exchange : NaN
  const ratesReady = Number.isFinite(satsPerUnit) && satsPerUnit > 0
  const quote = unitLabel + ':' + satsPerUnit
  const satsToInput = useCallback((sats: number) => ratesReady ? sats / satsPerUnit : NaN, [ratesReady, satsPerUnit])
  const parse = (raw: string, mode: 'payment' | 'limit' = 'payment') => parseAmountSats(raw, unit, satsPerUnit, mode)
  const invalidHint = unit.kind === 'sats' ? 'fees_invalid' : 'amount_decimal_hint'

  /** satoshis -> the string to seed the input field with */
  const formatForInput = useCallback((sats: number): string => {
    const value = satsToInput(sats)
    if (!Number.isFinite(value)) return ''
    if (unit.kind === 'sats') return String(value)
    if (unit.kind === 'bsv') {
      const whole = Math.floor(sats / SATS_PER_BSV)
      const fraction = String(sats % SATS_PER_BSV).padStart(8, '0').replace(/0+$/, '')
      return fraction ? whole + '.' + fraction : String(whole)
    }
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
    placeholder,
    ratesReady,
    satsToInput,
    parse, quote, invalidHint,
    formatForInput,
    formatWithUnit
  }
}

type AmountInputProps = Omit<TextFieldProps, 'value' | 'onChange' | 'type'> & {
  /** Current amount in satoshis, or null when the field is empty. */
  valueSats: number | null
  /** An invalid edit is distinct from an intentionally empty optional request. */
  onChangeSats: (satoshis: number | null, invalid: boolean) => void
  /** Show the unit as a start adornment instead of relying on the label. */
  showAdornment?: boolean
  /**
   * Offer a swap between the Settings unit and its counterpart (money ↔ sats) on the unit, and
   * show the amount in the other unit under the field. Needs the adornment. On by default.
   */
  swappable?: boolean
  /** Persist the chosen unit while a review or QR screen replaces this field. */
  swapState?: [boolean, (swapped: boolean) => void]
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
  swapState,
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
  const localSwap = useState(false)
  const [swapped, setSwapped] = swapState ?? localSwap

  // Fixed links, Max and quick amounts may be smaller than a cent. Never show a
  // rounded editable amount if typing it back would authorize a different payment.
  const exact = (source: typeof preferred) => valueSats === null || source.parse(source.formatForInput(valueSats)) === valueSats
  const [draft, setDraft] = useState<{ raw: string; sats: number | null; quote: string } | null>(null)
  const editing = draft && Object.is(draft.sats, valueSats) ? draft : null
  const requested = swapped ? other : preferred
  const typingOther = !editing && !exact(requested) ? !swapped : swapped
  const active = typingOther ? other : preferred
  const nextUnit = typingOther ? preferred : other
  const canSwap = swappable && showAdornment && nextUnit.ratesReady
  const shadow = canSwap ? nextUnit : null
  const { unit, adornmentLabel, placeholder: unitPlaceholder, ratesReady, formatForInput, parse, quote } = active
  const stale = !!editing && editing.quote !== quote
  const text = editing ? editing.raw : valueSats === null ? '' : formatForInput(valueSats)
  const invalid = !!text && parse(text) === null
  const [unitNews, setUnitNews] = useState('')

  // Invalidate a typed quote before review. A restored rate must not resurrect an old draft.
  useLayoutEffect(() => {
    if (!editing) {
      if (draft) setDraft(null)
      return
    }
    if (stale && editing.quote) {
      setDraft({ raw: '', sats: null, quote: '' })
      onChangeSats(null, true)
    }
  }, [editing, draft, stale, onChangeSats])

  const editAmount = (raw: string) => {
    const next = parse(raw)
    setSwapped(typingOther)
    setDraft(raw ? { raw, sats: next, quote } : null)
    onChangeSats(next, raw !== '' && next === null)
  }

  const swap = () => {
    if (invalid || !nextUnit.ratesReady || !exact(nextUnit)) return
    setSwapped(!typingOther)
    if (!stale) setDraft(null)
    setUnitNews(t('payy_amount_now_in', { unit: nextUnit.unitLabel }))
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
  const unitControl = !showAdornment ? null : canSwap && !invalid && exact(nextUnit)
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
      onChange={event => editAmount(event.target.value)}
      type="text"
      error={rest.error || invalid || stale}
      disabled={disabled || !ratesReady}
      placeholder={placeholder ?? unitPlaceholder}
      helperText={stale || !ratesReady ? t('amount_quote_changed') : invalid ? t(active.invalidHint, { decimals: active.decimals }) : shownHelper}
      inputProps={{ ...inputProps, onPaste: amountPaste(editAmount), inputMode: unit.kind === 'sats' ? 'numeric' : 'decimal' }}
      InputProps={InputProps}
      sx={{
        '& input': { fontVariantNumeric: 'tabular-nums' },
        // The resting label (the watermark before anything is typed) centred on the field's box, which can be
        // taller than MUI's default when the caller enlarges the number.
        ...(boxHeight ? { '& .MuiInputLabel-root:not(.MuiInputLabel-shrink)': { transform: `translate(14px, calc(${boxHeight / 2}px - 50%))` } } : {}),
        ...(unitControl ? { flex: 1, minWidth: 0 } : {}),
        ...sx
      }}
    />
  )
  if (!unitControl) return field
  return <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, width: (rest as { fullWidth?: boolean }).fullWidth ? '100%' : undefined }}>{field}{unitControl}</Box>
}

export default AmountInput
