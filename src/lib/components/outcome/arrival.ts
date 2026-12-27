// The foreground Get paid screen can present the receipt itself. All other
// arrivals (including subsequent ones) stay in the app-wide toast queue.
export interface Arrival {
  amount: number
  sender?: string
  pending?: boolean
  txid?: string
  message?: string
}
let present: ((arrival: Arrival) => boolean) | undefined

export function listenForArrivals(handler: (arrival: Arrival) => boolean) {
  present = handler
  return () => {
    if (present === handler) present = undefined
  }
}

export function showArrival(arrival: Arrival) {
  return (
    !!present &&
    document.hasFocus() &&
    !document.hidden &&
    !document.querySelector('[aria-modal="true"]') &&
    present(arrival)
  )
}
