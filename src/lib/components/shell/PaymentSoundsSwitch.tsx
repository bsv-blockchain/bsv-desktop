/**
 * The "Payment sounds" preference (utils/paymentSounds.ts) for Settings, kept in step with changes
 * made in another window.
 */
import { useEffect, useState } from 'react'
import { readPaymentSoundsEnabled, subscribePaymentSoundsEnabled, writePaymentSoundsEnabled } from '../../utils/paymentSounds'

export function usePaymentSoundsEnabled(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState(() => readPaymentSoundsEnabled())
  useEffect(() => subscribePaymentSoundsEnabled(setEnabled), [])
  return [enabled, writePaymentSoundsEnabled]
}
