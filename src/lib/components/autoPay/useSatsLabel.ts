import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

/** "1,000 sats", in the reader's language: the auto-pay and payment-check choices are in sats. */
export function useSatsLabel () {
  const { t, i18n } = useTranslation()
  return useCallback((sats: number) => t('autopay_sats', { amount: sats.toLocaleString(i18n.language) }), [t, i18n.language])
}
