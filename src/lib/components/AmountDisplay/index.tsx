/* eslint-disable react/prop-types */
import { ReactNode, useState, useEffect, useContext } from 'react'
import { Tooltip, Typography, useTheme } from '@mui/material'
import { formatSatoshis, formatSatoshisAsFiat, lessThanCent, satoshisOptions, tinyFiat } from './amountFormatHelpers'
import { ExchangeRateContext } from './ExchangeRateContextProvider'
import { WalletContext } from '../../WalletContext'

type Props = {
  abbreviate?: boolean,
  showPlus?: boolean,
  description?: string,
  children: ReactNode,
  showFiatAsInteger?: boolean,
  /**
   * Only the other form of the amount, plain (no tooltip): the money value when amounts are shown
   * in BSV or satoshis, the satoshis when they are shown in money. Nothing until a rate is known.
   */
  counterpart?: boolean
}

/**
 * AmountDisplay component shows an amount in either satoshis or fiat currency.
 * The component allows the user to toggle between viewing amounts in satoshis or fiat,
 * and cycle through different formatting options.
 * 
 * @param {object} props - The props that are passed to this component
 * @param {boolean} props.abbreviate - Flag indicating if the displayed amount should be abbreviated
 * @param {boolean} props.showPlus - Flag indicating whether to show a plus sign before the amount
 * @param {number|string} props.children - The amount (in satoshis) to display, passed as the child of this component
 *
 * Note: The component depends on the ExchangeRateContext for several pieces of data related to
 * currency preference, exchange rates, and formatting options.
 */
/**
 * Amounts read left to right in every language, isolated from the text around them, so the sign,
 * number and unit stay together in that order ("-156 sats", not "sats 156-" in Arabic).
 */
const amountStyle = { fontVariantNumeric: 'tabular-nums', unicodeBidi: 'isolate' } as const

const AmountDisplay: React.FC<Props> = ({ abbreviate, showPlus, description, children, showFiatAsInteger, counterpart }) => {
  // State variables for the amount in satoshis and the corresponding formatted strings
  const [satoshis, setSatoshis] = useState(NaN)
  const [formattedSatoshis, setFormattedSatoshis] = useState('...')
  const [formattedFiatAmount, setFormattedFiatAmount] = useState('...')
  const theme = useTheme()

  // Get current settings directly from context
  const { settings } = useContext(WalletContext)
  const settingsCurrency: string = (settings?.currency || '').toString().toUpperCase()

  // Retrieve necessary values and functions from the ExchangeRateContext
  const ctx = useContext<any>(ExchangeRateContext)
  const {
    // Exchange rate context...
    satoshisPerUSD, eurPerUSD, gbpPerUSD,
    // Shared display format context...
    isFiatPreferred, fiatFormatIndex, satsFormatIndex,
    // display format update methods...
    toggleIsFiatPreferred, cycleFiatFormat, cycleSatsFormat
  } = ctx

  const opts = satoshisOptions
  const fiatFormat = opts.fiatFormats[fiatFormatIndex % opts.fiatFormats.length]
  const satsFormat = opts.satsFormats[satsFormatIndex % opts.satsFormats.length]

  // Incoming amounts use the success colour; everything else inherits the
  // surrounding text colour. The +/- sign always carries the meaning (WCAG 1.4.1).
  const [color, setColor] = useState('inherit')

  // --- helper: compute numeric fiat value for USD/EUR/GBP
  const computeFiatNumeric = (sats: number, code: 'USD' | 'EUR' | 'GBP'): number | null => {
    if (!satoshisPerUSD) return null
    const usd = sats / satoshisPerUSD // USD = sats / (sats per USD)
    if (code === 'USD') return usd
    if (code === 'EUR') return eurPerUSD ? usd * eurPerUSD : null
    if (code === 'GBP') return gbpPerUSD ? usd * gbpPerUSD : null
    return null
  }

  // --- helper: smart-format small fiat numbers with 3 significant digits
  const formatSmallFiat = (value: number, code: 'USD' | 'EUR' | 'GBP'): string => {
    // Use currency style but cap to 3 significant digits; no grouping to keep it compact
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      minimumSignificantDigits: 3,
      maximumSignificantDigits: 3,
      useGrouping: false
    }).format(value)
  }

  // Update the satoshis and formattedSatoshis whenever the relevant props change
  useEffect(() => {
    if (Number.isInteger(Number(children))) {
      const newSatoshis = Number(children)
      setSatoshis(newSatoshis)
      // Figure out the correctly formatted amount, prefix, and color
      const satoshisToDisplay = formatSatoshis(newSatoshis, showPlus, abbreviate, satsFormat, settingsCurrency)
      if (description === 'Return to your Metanet Balance') {
        setFormattedSatoshis(`+${satoshisToDisplay}`)
        setColor(theme.palette.success.main)
      } else if (description === 'Spend from your Metanet Balance') {
        setFormattedSatoshis(`-${satoshisToDisplay}`)
        setColor('inherit')
      } else if (satoshisToDisplay.startsWith('+')) { 
        setFormattedSatoshis(satoshisToDisplay)
        setColor(theme.palette.success.main)
      } else if (satoshisToDisplay.startsWith('-')) { 
        setFormattedSatoshis(satoshisToDisplay)
        setColor('inherit')
      } else {
        setFormattedSatoshis(satoshisToDisplay)
        setColor('inherit')
      }
    } else {
      setSatoshis(NaN)
      setFormattedSatoshis('...')
    }
  }, [children, showPlus, abbreviate, satsFormat, settingsCurrency, settings, theme]) 

  // When satoshis or the exchange rate context changes, update the formatted fiat amount
  useEffect(() => {
    if (!isNaN(satoshis) && satoshisPerUSD) {
      // Keep your existing formatted output first
      const newFormattedFiat = formatSatoshisAsFiat(
        satoshis, satoshisPerUSD, fiatFormat, settingsCurrency, eurPerUSD, gbpPerUSD, showFiatAsInteger
      ) || '...'

      // Determine which currency code is in play for numeric calculation
      const code: 'USD' | 'EUR' | 'GBP' =
        (settingsCurrency === 'EUR' ? 'EUR'
        : settingsCurrency === 'GBP' ? 'GBP'
        : 'USD') // default USD when settingsCurrency is empty or USD/other

      const fiatNumeric = computeFiatNumeric(satoshis, code)

      if (fiatNumeric !== null && tinyFiat(fiatNumeric) && !showFiatAsInteger) {
        // Under a cent: "< US$0.01", not a string of zeros (the exact sats are in the tooltip).
        setFormattedFiatAmount(lessThanCent(fiatNumeric, undefined, code))
      } else if (fiatNumeric !== null && Math.abs(fiatNumeric) > 0 && Math.abs(fiatNumeric) < 1) {
        // Under a unit: at most 3 significant digits (US$0.0523)
        setFormattedFiatAmount(formatSmallFiat(fiatNumeric, code))
      } else {
        setFormattedFiatAmount(newFormattedFiat)
      }
    } else {
      setFormattedFiatAmount('...')
    }
  }, [satoshis, satoshisPerUSD, fiatFormat, settingsCurrency, eurPerUSD, gbpPerUSD, showFiatAsInteger]) 

  // Plain text: this used to be a button that did nothing, and it sat inside
  // other buttons (accordion summaries), which assistive tech can't operate (WCAG 4.1.2).
  const renderAccessibleAmount = (content: string) => (
    <span dir="ltr" style={{ color, ...amountStyle }}>{content}</span>
  );

  if (counterpart) {
    const fiatShown = settingsCurrency ? ['USD', 'EUR', 'GBP'].includes(settingsCurrency) : isFiatPreferred
    const other = fiatShown ? formattedSatoshis : formattedFiatAmount
    return other && other !== '...' ? <span dir="ltr" style={amountStyle}>{other}</span> : null
  }

  // Updated component return with direct event handling
  if (settingsCurrency) {
    return ['USD', 'EUR', 'GBP'].indexOf(settingsCurrency) > -1
      ? (
        <Tooltip disableInteractive title={<Typography variant='inherit' color='inherit' sx={{ fontVariantNumeric: 'tabular-nums' }}>{formattedSatoshis}</Typography>} arrow>
          <span dir="ltr" style={{ color, ...amountStyle }}>{formattedFiatAmount}</span>
        </Tooltip>
      )
      : (
        <Tooltip disableInteractive title={<Typography variant='inherit' color='inherit' sx={{ fontVariantNumeric: 'tabular-nums' }}>{formattedFiatAmount}</Typography>} arrow>
          <span dir="ltr" style={{ color, ...amountStyle }}>{formattedSatoshis}</span>
        </Tooltip>
      )
  } else {
    return isFiatPreferred
      ? (
        <Tooltip title={<Typography variant='inherit' color='inherit' sx={{ fontVariantNumeric: 'tabular-nums' }}>{formattedSatoshis}</Typography>} arrow>
          {renderAccessibleAmount(formattedFiatAmount)}
        </Tooltip>
      )
      : (
        <Tooltip title={<Typography variant='inherit' color='inherit' sx={{ fontVariantNumeric: 'tabular-nums' }}>{formattedFiatAmount}</Typography>} arrow>
          {renderAccessibleAmount(formattedSatoshis)}
        </Tooltip>
      )
  }
}

export default AmountDisplay
