/**
 * Direct delivery on the Payments page: Pay tries live first and asks before using the message
 * box (no delivery choice), saved payments retry either way, and how the page is wired to the
 * C3 flows. The repo has no DOM test environment, so the page's decisions
 * live in delivery.ts and the wiring is checked in source.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as delivery from '../src/lib/pages/Dashboard/Payments/delivery'
import { deliveryProblem } from '../src/lib/pages/Dashboard/Payments/delivery'
import { networkLabel } from '../src/lib/pages/Dashboard/Payments/paymentProtocol'

const ready = { client: {}, via: 'messagebox' as const, error: '', notice: '' }

describe('whether a wallet payment can be delivered', () => {
  it('no longer offers a delivery choice to explain', () => {
    expect('DELIVERY_HELP' in delivery).toBe(false)
  })

  it('needs a connected message box for message box delivery only', () => {
    expect(deliveryProblem('messagebox', { messageBoxAvailable: true, directPay: { client: null, via: null, error: '', notice: '' } })).toBe('')
    expect(deliveryProblem('messagebox', { messageBoxAvailable: false, directPay: ready })).toMatch(/set it up in Wallet settings/)
    expect(deliveryProblem('direct', { messageBoxAvailable: false, directPay: ready })).toBe('')
  })

  it('needs a direct-pay client for direct delivery, and says why there is none when it is known', () => {
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: null, via: null, error: '', notice: '' } })).toMatch(/not ready/)
    const failed = 'Direct payments could not be set up: bad options'
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: null, via: null, error: failed, notice: '' } })).toBe(failed)
    const notice = 'Direct payments reach other wallets through the message box. Connect a message box in Settings, or use a relay server.'
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: null, via: null, error: '', notice } })).toBe(notice)
  })

  it('explains why direct delivery cannot reach anyone when no signaler is set up', () => {
    const error = 'Enter a relay server address in Settings, or use the message box for direct payments.'
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: {}, via: null, error, notice: '' } })).toBe(error)
    const notice = 'Direct payments reach other wallets through the message box. Connect a message box in Settings, or use a relay server.'
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: {}, via: null, error: '', notice } })).toBe(notice)
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: {}, via: null, error: '', notice: '' } })).toMatch(/Settings/)
  })

  it('still allows direct sending while receiving is off or failing', () => {
    expect(deliveryProblem('direct', { messageBoxAvailable: true, directPay: { client: {}, via: 'relay', error: 'Direct payments cannot be received: relay down', notice: '' } })).toBe('')
  })
})

// The Receive tab's live payments card (liveStatus) is tested in delivery.test.ts.

describe('Payments page wiring', () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments/index.tsx'), 'utf8')
  // Pay's steps (step 1, Who, and step 3, the review) live beside the page.
  const step = (name: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments/steps', name), 'utf8')
  const reviewStep = step('PayReview.tsx')

  it('splits availability into the message box and live sending, which needs a signaler', () => {
    expect(page).toMatch(/const messageBoxAvailable = !!peerPayClient && useMessageBox && !!messageBoxUrl/)
    expect(page).toMatch(/const directSendable = !!directPay\.client && directPay\.via !== null/)
    expect(page).not.toMatch(/const available =/)
    expect(page).not.toMatch(/[!(&|]\s*available\b/)
  })

  it('asks nobody how to deliver: no Delivery toggle, no delivery in the review', () => {
    expect(page).not.toMatch(/aria-label="Delivery"/)
    expect(page).not.toMatch(/DELIVERY_HELP|useState<Delivery>|Delivery: /)
    expect(page).not.toMatch(/Confirm & send/)
    expect(page).toMatch(/setReview\(\{ target, amount: sendAmount!, name: recipientLabel \|\| short\(target\.recipient\) \}\)/)
    expect(page).toMatch(/request, name: short\(request\.sender\) \}\)/)
  })

  it('pays live first through payIdentity, and pays requests and the fallback through the message box only', () => {
    expect(page).toMatch(/import \{ payIdentity, type FallbackReason \} from '\.\/payFlow'/)
    expect(reviewStep).toMatch(/import \{ fallbackPrompt, type FallbackReason \} from '\.\.\/payFlow'/)
    // Live payments are answered only while the Receive tab is showing.
    expect(page).toMatch(/useEffect\(\(\) => \(tab === 'receive' \? openLiveReceiving\(\) : undefined\), \[tab, openLiveReceiving\]\)/)
    expect(page).toMatch(/const direct = !viaMessageBox && !review\.request && directSendable \? async \(\) => \{/)
    expect(page).toMatch(/const messageBox = messageBoxAvailable \? async \(\) => \{/)
    expect(page).toMatch(/const outcome = await payIdentity\(\{ direct, messageBox, name: review\.name \}\)/)
    expect(page).toMatch(/if \(outcome\.kind === 'ask_fallback'\) \{ setFallback\(outcome\.reason\); return \}/)
    expect(page).toMatch(/t\('payy_paid_live', \{ name: review\.name, amount: formatAmount\(review\.amount\) \}\)/)
  })

  it('sends a live payment with deliverDirect, saving the row before broadcast, marking it delivered, cancellable', () => {
    expect(page).toMatch(/import \{ deliverDirect \} from '\.\/directPayments'/)
    const call = page.slice(page.indexOf('await deliverDirect({'), page.indexOf('return { ackStatus: ack.status }'))
    expect(call).toMatch(/client: directPay\.client/)
    expect(call).toMatch(/recipient: target\.recipient, amount: review\.amount, host: target\.host,/)
    // Both write from the rows stored at that moment (see directCodes.test.ts wiring).
    // Once the payment exists, Cancel no longer applies (desktop review minor 2).
    expect(call).toMatch(/persist: row => \{ addOutgoing\(row\); sentTxid = row\.txid; prepared = true; dialAbort\.current = null; setReaching\(false\) \}/)
    expect(call).toMatch(/markDelivered: markOutgoingDelivered, signal: dial\.signal \}\)/)
    // Cancel while reaching aborts the dial and says nothing more.
    expect(page).toMatch(/if \(dial\.signal\.aborted && !prepared && outcome\.kind !== 'paid_live'\) \{ setReview\(null\); return \}/)
  })

  // Desktop review minors 1 and 15.
  it('never offers the message box once the payment exists, and aborts a dial on unmount or a wallet, network or profile change', () => {
    const guard = page.indexOf("if (outcome.kind === 'ask_fallback' && prepared) throw new Error(")
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(page.indexOf("if (outcome.kind === 'ask_fallback') { setFallback(outcome.reason); return }"))
    expect(page).toMatch(/useEffect\(\(\) => \{ dialAbort\.current\?\.abort\(\); setReview\(null\);[^\n]*\}, \[wallet, chain, activeProfile\?\.identityKey\]\)/)
    expect(page).toMatch(/useEffect\(\(\) => \(\) => dialAbort\.current\?\.abort\(\), \[\]\)/)
  })

  it('shows the fallback prompt inside the review, with Send to message box and Cancel, and Pay / Reaching otherwise', () => {
    const dialog = reviewStep
    expect(page).toMatch(/<PayReview [^\n]*fallback=\{fallback\}[^\n]*send=\{send\} closeReview=\{closeReview\}[^\n]*cancelReaching=\{cancelReaching\}/)
    expect(dialog).toMatch(/\{fallback && review && <Alert severity="warning">\{fallbackPrompt\(fallback, review\.name\)\}<\/Alert>\}/)
    expect(dialog).toMatch(/onClick=\{closeReview\}>\{t\('msgbox_cancel'\)\}<\/Button><Button size="large" sx=\{\{ flex: 1 \}\} variant="contained" disabled=\{busy \|\| switchingNetwork \|\| shortOfFunds \|\| repeat === false\} aria-describedby=\{shortOfFunds \? 'payments-review-funds' : undefined\} onClick=\{\(\) => void send\(true\)\}>\{busy \? t\('payy_sending'\) : t\('payy_send_to_box'\)\}/)
    // This step checks the total. Only the funded review names the exact debit.
    expect(dialog).toMatch(/\{busy \? reaching \? t\('payy_reaching', \{ name: review\?\.name \}\) : t\('payy_sending'\) : payLabel\}/)
    expect(page).toContain("payLabel={t('debit_check')}")
    expect(dialog).not.toContain("t('paystep_line_total')")
    expect(dialog).toMatch(/\{reaching && <Button[^\n]*onClick=\{cancelReaching\}>\{cancelling \? t\('payy_cancelling'\) : t\('msgbox_cancel'\)\}/)
  })

  it('finds people by name, handle, email or a pasted identity key, with a scanner on step 1 and no nearby payments', () => {
    expect(page).toMatch(/placeholder=\{t\('payy_recipient_placeholder'\)\}/)
    expect(page).toMatch(/options=\{recipientOptions\}/)
    expect(page).toMatch(/option\.badgeLabel/)
    expect(page).not.toMatch(/nearby|Nearby/)
    // Step 1 offers Scan a code inside the empty field (the scanner reads through readCode).
    expect(page).toMatch(/\{!recipient && <Button size="small" onClick=\{\(\) => setScan\(true\)\}/)
    expect(page).toMatch(/<QrScanner open=\{scan\} onClose=\{closeScan\} onRead=\{readCode\} \/>/)
    // A scanned or pasted face-to-face code stays the recipient (for its amount); the field shows its payee.
    expect(page).toMatch(/if \(isFaceToFaceCode\(value\)\) \{ identitySearch\.handleInputChange\(null, '', 'clear'\); adoptCode\(value\); return \}/)
    expect(page).toMatch(/if \(isFaceToFaceCode\(value\)\) \{ setRecipientLabel\(short\(parsed\.recipient\)\); void identityName\(wallet, adminOriginator, parsed\.recipient\)/)
    // Once someone is chosen the card below names them; the field's help line steps aside (no id shown twice).\n    expect(page).toMatch(/helperText=\{target \? undefined/)
    expect(page).toMatch(/disabled=\{!target \|\| ownIdentity \|\|/)
    // The tabs are named as on the Wallet screen (Send, Get paid), each with its shortcut.
    expect(page).toMatch(/aria-label=\{t\('payy_options'\)\}[\s\S]*?<Tab value="send"[\s\S]*?t\('home_pay'\)[\s\S]*?<Tab value="receive"[\s\S]*?t\('home_get_paid'\)[\s\S]*?<\/Tabs>/)
  })

  it('says why a wallet identity cannot be paid only when neither live nor the message box can', () => {
    expect(page).toMatch(/const identityIssue = !messageBoxAvailable && !directSendable \? deliveryProblem\('messagebox', \{ messageBoxAvailable, directPay \}\) : ''/)
    expect(page).toMatch(/\{target\?\.kind === 'identity' && identityIssue && <Alert severity="warning">\{identityIssue\}<\/Alert>\}/)
  })

  it('records message box rows as such', () => {
    expect(page).toMatch(/\{ \.\.\.original, via: 'messagebox' as const/)
  })

  it('resolves a recipient service before signing, and routes completed rows to receipt-only recovery', () => {
    const handler = page.slice(page.indexOf('const shareReceipt ='), page.indexOf('const payAuth ='))
    expect(page).toMatch(/await prepareRoutedPayment\(peerPayClient!, wallet, target.recipient/)
    expect(page).toContain('rows={outgoing.filter(canShareReceipt)}')
    expect(handler).toContain('await redeliverReceipt(')
    expect(handler).not.toMatch(/broadcastPayment|createAction|prepareMessageBoxPayment|deliverDirect/)
    const sent = step('PaySent.tsx')
    expect(page).toContain('pendingTitle = pendingReceipt(outcome)')
    expect(page).toContain('paid?.pendingTitle ? t(paid.pendingTitle)')
    expect(page).toContain("if (ack.status === 'accepted') notify(t('payy_saved_delivered'))")
    expect(page).toContain("else toast.info(t('pay_credit_wait'))")
    expect(sent).toContain('if (sent.pendingTitle) return')
    expect(sent).toContain('{!sent.pendingTitle && <Button onClick={onPayAgain}')
    expect(sent).toContain("sent.pendingTitle ? t(sent.pendingTitle)")
    expect(reviewStep).toContain('onChange={event => onRepeat(event.target.checked)}')
  })

  it('shows how each saved payment was sent and retries it either way with the same transaction', () => {
    expect(page).toMatch(/payment\.via === 'direct' \? 'payy_saved_to_direct' : 'payy_saved_to_box'/)
    expect(page).toMatch(/>\{t\('payy_retry_box'\)\}<\/Button>/)
    expect(page).toMatch(/>\{t\('payy_retry_direct'\)\}<\/Button>/)
    expect(page).toMatch(/existing: payment/)
  })

  // Arrivals are toasted app-wide by PaymentToasts (with receivedNotice for a payment only kept
  // on this device), so the page no longer listens for them itself.
  it('leaves announcing arrivals to PaymentToasts', () => {
    expect(page).not.toMatch(/direct-payment-received/)
    const toasts = fs.readFileSync(path.resolve(__dirname, '../src/lib/components/PaymentToasts.tsx'), 'utf8')
    expect(toasts).toMatch(/window\.addEventListener\('direct-payment-received', onLive\)/)
    expect(toasts).toMatch(/window\.addEventListener\('messagebox-payment-received', onMessageBox\)/)
    expect(toasts).toMatch(/detail\.status !== 'accepted'\) \{ toast\.warning\(receivedNotice\(detail\)\.text\)/)
    const ui = fs.readFileSync(path.resolve(__dirname, '../src/lib/UserInterface.tsx'), 'utf8')
    expect(ui).toMatch(/<Toasts \/>\n\s*<PaymentToasts \/>/)
  })

  it('shows the live payments card on the Receive tab, even without a message box, with Settings when off', () => {
    expect(page).toMatch(/const live = liveStatus\(directPay\)/)
    const receive = page.slice(page.indexOf("{tab === 'receive' &&"), page.indexOf('</Paper>', page.indexOf("{tab === 'receive' &&")))
    expect(receive).toMatch(/\{live\.title\}/)
    expect(receive).toMatch(/\(live\.tone === 'off' \|\| live\.tone === 'error'\) && <Button size="small" onClick=\{\(\) => history\.push\('\/dashboard\/settings\/advanced#direct-payments'\)/)
    expect(receive.indexOf('{live.title}')).toBeLessThan(receive.indexOf('!messageBoxAvailable ?'))
  })

  it('lists message box payments received automatically, with Retry for failures, and no Add to wallet', () => {
    expect(page).toMatch(/t\('payments_v2_tab_arrived'\)/)
    // Message box payments that couldn't be added are listed with Retry; everything that did come in
    // (address, direct and message box payments) is listed from the wallet itself, with its status.
    expect(page).toMatch(/const failedRecords = messageBoxReceived\.filter\(record => record\.status === 'failed'\)\.slice\(0, 20\)/)
    expect(page).toMatch(/\{failedRecords\.map\(record =>/)
    expect(page).toMatch(/overview\.actions\.filter\(action => action\.satoshis > 0\)/)
    expect(page).toMatch(/<ActivityList actions=\{incoming\}/)
    expect(page).toMatch(/onClick=\{\(\) => void retryReceived\(record\.messageId\)\}/)
    expect(page).not.toMatch(/Add to wallet|acceptPayment|listIncomingPayments\(/)
    // refresh() lists payment requests only.
    const refresh = page.slice(page.indexOf('const refresh = useCallback'), page.indexOf('const deliver = async'))
    expect(refresh).toMatch(/listIncomingPaymentRequests\(messageBoxUrl\)/)
  })


  // Final review M18: switching tabs clears `error`; this warning must stay while it is true.
  it('keeps warning that saved payments could not be read, across tab changes', () => {
    expect(page).toMatch(/const rows = readOutbox\(outboxKey\); setOutboxUnreadable\(!rows\); setOutgoing\(rows \?\? \[\]\)/)
    expect(page).toMatch(/\{outboxUnreadable && <Alert severity="warning" sx=\{\{ mb: 2 \}\}>\{t\('payy_outbox_unreadable'\)\}/)
    expect(page).not.toMatch(/setError\('Saved payments could not be read/)
  })

  it('always shows the identity as a payment QR on Receive, with or without a message box', () => {
    expect(page).toMatch(/peerPayLink\(identity, useMessageBox && messageBoxUrl \? messageBoxUrl : undefined, requestAmount \?\? undefined, linkNote, chain\)/)
    const receive = page.slice(page.indexOf("{tab === 'receive' &&"), page.indexOf('</Paper>', page.indexOf("{tab === 'receive' &&")))
    expect(receive.indexOf('<QRCodeSVG value={receiveLink}')).toBeGreaterThan(-1)
    expect(receive.indexOf('<QRCodeSVG value={receiveLink}')).toBeLessThan(receive.indexOf('!messageBoxAvailable ?'))
    expect(receive).toMatch(/t\('payy_qr_invalid'\)/)
  })
})

describe('network names on the Payments page', () => {
  it('names each network as the Payments chip always has', () => {
    expect(networkLabel('main')).toBe('Mainnet')
    expect(networkLabel('test')).toBe('Testnet')
    expect(networkLabel('ttn')).toBe('TeraTestnet')
    expect(networkLabel('tstn')).toBe('TeraScaling Testnet')
  })

  // Final review M20/M25: a code from another wallet can name any network.
  it('names a network it does not know by the code\'s own id, never as another network', () => {
    for (const chain of ['stn', 'mainnet', 'regtest', 'constructor']) expect(networkLabel(chain)).toBe(chain)
  })

  it('uses those names in the chip and in every confirmation, never the raw chain id', () => {
    const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments', file), 'utf8')
    const page = read('index.tsx'), protocol = read('paymentProtocol.ts'), review = read('steps/PayReview.tsx')
    expect(page).toMatch(/<Chip size="small" label=\{networkLabel\(chain\)\} sx=\{/)
    expect(review).toMatch(/t\('pay_review_test_network', \{ network: networkLabel\(chain\) \}\)/)
    expect(review).not.toMatch(/chain\.toUpperCase\(\)|chain === 'main' \?/)
    expect(protocol).toMatch(/say\('payproto_wrong_network', 'This request is for \{\{theirs\}\}, but your wallet is on \{\{yours\}\}\.[^']*', \{ theirs: networkLabel\(theirs\), yours: networkLabel\(chain\) \}\)/)
    expect(page).not.toMatch(/chain\.toUpperCase\(\)/)
    expect(page).not.toMatch(/chain === 'main' \?/)
  })
})

describe('a payment error is shown once', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Payments', file), 'utf8')

  it('Send: in the review step while it is open, on the page otherwise', () => {
    const page = read('index.tsx'), review = read('steps/PayReview.tsx')
    expect(page).toMatch(/\{error && !review && <Alert severity="error" onClose=\{\(\) => setError\(''\)\} sx=\{\{ mb: 2 \}\}>\{error\}<\/Alert>\}/)
    expect(page).toMatch(/\{step === 'review' && review && <PayReview [^\n]*error=\{error\}/)
    expect(review).toMatch(/\{error && <Alert severity="error">\{error\}<\/Alert>\}/)
    expect(page.match(/\{error && /g)).toHaveLength(1)
    expect(review.match(/\{error && /g)).toHaveLength(1)
  })

  // Final review D7/M17: an earlier attempt's error ("Nothing was spent", "do not send a new
  // payment") must not appear inside a new review as if it were this payment's.
  it('Send: Review payment and Review & pay start without the last attempt\'s error', () => {
    const page = read('index.tsx')
    expect(page).toMatch(/onClick=\{openReview\}>\{t\('paystep_next'\)\}<\/Button>/)
    expect(page).toMatch(/setNotice\(''\); setError\(''\); setReview\(\{ target, amount: sendAmount!, name: recipientLabel \|\| short\(target\.recipient\) \}\)/)
    expect(page).toMatch(/onClick=\{\(\) => \{ setError\(''\); setReview\(\{ target: \{ kind: 'identity', recipient: request\.sender \}, amount: request\.amount, request, name: short\(request\.sender\) \}\) \}\}>\{t\('payy_review_pay'\)\}<\/Button>/)
  })

  // Clearing the error drops its "do not send a new payment"; the review says it itself instead.
  it('Send: the review warns of a saved payment to the same wallet that was never delivered', () => {
    const page = read('index.tsx')
    expect(page).toMatch(/const savedForReview = review\?\.target\.kind === 'identity' \? pending\.find\(row => row\.recipient === review\.target\.recipient\) : undefined/)
    expect(page).toMatch(/savedSats=\{savedForReview \? savedForReview\.amount\.toLocaleString\(i18n\.language\) : undefined\}/)
    expect(read('steps/PayReview.tsx')).toMatch(/\{savedSats && <Alert severity="warning">\{t\('payy_saved_exists', \{ sats: savedSats \}\)\}<\/Alert>\}/)
  })
})
