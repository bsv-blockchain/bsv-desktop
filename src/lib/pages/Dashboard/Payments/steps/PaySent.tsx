import type { Ref } from 'react'
import PaymentOutcome from '../../../../components/outcome/PaymentOutcome'
import { paymentState } from '../../../../components/outcome/outcomePolicy'
import { playPaymentSound } from '../../../../sounds/playPaymentSound'

export interface SentPayment {
  recipient: string
  kind: 'identity' | 'address'
  name: string
  amount: number
  message: string
  photo?: string
  saveAs?: { name: string }
  txid?: string
  broadcast?: boolean
  pending?: boolean
  uncertain?: boolean
  repeat?: boolean
}

export function sentState(sent: SentPayment) {
  return paymentState({
    direction: 'sent',
    uncertain: sent.uncertain,
    broadcast: sent.broadcast,
    verification: sent.pending ? 'pending' : 'verified'
  })
}

// Revisiting the Sent step must not replay a payment sound.
const sounded = new WeakSet<SentPayment>()

export default function PaySent({
  headingRef,
  sent,
  first,
  onDone,
  onPayAgain,
  onSave,
  onFavourite,
  onSplit
}: {
  headingRef: Ref<HTMLHeadingElement>
  sent: SentPayment
  first: boolean
  onDone: () => void
  onPayAgain: () => void
  onSave: () => void
  onFavourite?: () => Promise<void>
  onSplit?: (amount: number) => void
}) {
  return (
    <PaymentOutcome
      {...sent}
      headingRef={headingRef}
      state={sentState(sent)}
      first={first}
      onDone={onDone}
      onPayAgain={onPayAgain}
      onSave={sent.saveAs ? onSave : undefined}
      onFavourite={onFavourite}
      onSplit={onSplit}
      onFeedback={() => {
        if (sounded.has(sent)) return
        sounded.add(sent)
        playPaymentSound('send')
      }}
    />
  )
}
