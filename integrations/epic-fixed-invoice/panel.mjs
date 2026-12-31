import { decodeCode } from '@bsv/epic/core'
import { connect } from './wallet.mjs'
import styles from './panel.css?inline'

const sats = (value) => value.toLocaleString() + (value === 1 ? ' sat' : ' sats')
function validCode(text) {
  try {
    return decodeCode(text).scheme === 'epic-unsafe'
  } catch {
    return false
  }
}

function explainFailure(error, issuer) {
  const message = typeof error?.message === 'string' ? error.message : ''
  if (
    /^(failed to fetch|fetch failed|load failed|network request failed|networkerror when attempting to fetch resource)\.?$/i.test(
      message
    )
  )
    return 'Couldn’t reach the wallet network. Check your connection and try again.'
  if (error?.code === 'WERR_INSUFFICIENT_FUNDS' || /insufficient funds/i.test(message))
    return issuer
      ? 'Add a little BSV to this profile for the invoice marker and fees, then resume the invoice.'
      : 'This profile needs more BSV to cover the payment and fees.'
  if (message === 'Expected one active fixed-key invoice.')
    return 'Couldn’t verify a unique invoice. Check the code with the issuer before paying.'
  if (message === 'This private overlay has no evidence for that code.')
    return 'Invoice not found on this local service. Check the code and try again shortly.'
  if (message === 'Invoice marker is no longer listed as spendable.')
    return 'This invoice may already be paid. Check Activity before trying again.'
  if (message === 'Unexpected additional output.')
    return 'This payment includes an unverified output. Review the wallet activity before trying again.'
  return message || 'The wallet could not complete this request.'
}

function node(parent, tag, text, className) {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (className) el.className = className
  parent.append(el)
  return el
}
function button(parent, label, primary = false) {
  const el = node(parent, 'button', label)
  el.type = 'button'
  el.toggleAttribute('data-primary', primary)
  return el
}
function detail(list, title, value, mono = false) {
  node(list, 'dt', title)
  const row = node(list, 'dd')
  return node(row, mono ? 'code' : 'span', value)
}
function review(host, signal, title, rows, note, action) {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const dialog = node(host, 'dialog')
    dialog.setAttribute('aria-label', title)
    node(dialog, 'h2', title)
    node(dialog, 'p', note)
    const list = node(dialog, 'dl', '', 'epic-details')
    const identities = rows.filter(([, , mono]) => mono)
    for (const row of rows.filter(([, , mono]) => !mono)) {
      const value = detail(list, ...row)
      if (row[0] === 'Wallet debit') value.parentElement.className = 'epic-total'
    }
    if (identities.length) {
      const section = node(dialog, 'section', '', 'epic-destination')
      const keys = node(section, 'dl')
      for (const row of identities) detail(keys, ...row)
    }
    const actions = node(dialog, 'div', '', 'epic-actions')
    const cancel = button(actions, 'Cancel')
    const confirm = button(actions, action, true)
    const finish = (ok) => {
      signal.removeEventListener('abort', abort)
      dialog.close()
      dialog.remove()
      resolve(ok)
    }
    const abort = () => finish(false)
    cancel.onclick = abort
    confirm.onclick = () => finish(true)
    dialog.oncancel = (e) => {
      e.preventDefault()
      abort()
    }
    signal.addEventListener('abort', abort, { once: true })
    dialog.showModal()
    cancel.focus()
  })
}

// Hosts with payment authentication reject older bundles that lack this hook.
export const paymentAuthVersion = 2

export function mount(root, options) {
  const ttn = import.meta.env?.DEV && import.meta.env.VITE_EPIC_TTN === '1'
  return mountInvoicePanel(root, options, connect, ttn ? 'TTN · Test sats' : 'BSV mainnet')
}

// The view uses the same account interface in both native hosts and the funded UI test.
export function mountInvoicePanel(root, options, openAccount, network = 'BSV mainnet') {
  const issuer = options.role === 'issuer'
  const controller = new AbortController()
  const { signal } = controller
  const current = () => !signal.aborted && options.isCurrent()
  const host = document.createElement('section')
  host.className = 'epic-invoice'
  host.dataset.role = options.role
  root.replaceChildren(host)
  node(host, 'style', styles)
  const header = node(host, 'header')
  const title = node(header, 'h3')
  node(header, 'span', 'EPIC · ' + network, 'epic-network')
  const hint = node(host, 'p')
  const form = node(host, 'form', '', 'epic-form')
  const label = node(form, 'label', issuer ? 'Invoice amount' : 'Invoice code')
  const field = node(label, 'span', '', 'epic-input')
  const input = node(field, 'input')
  input.type = 'text'
  input.inputMode = issuer ? 'numeric' : 'text'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.placeholder = issuer ? 'Enter amount' : 'epic-unsafe:…'
  if (issuer) node(field, 'span', 'sats', 'epic-unit')
  const primary = button(form, issuer ? 'Review invoice' : 'Review payment', true)
  primary.type = 'submit'
  const details = node(host, 'dl', '', 'epic-details')
  const technical = node(host, 'details', '', 'epic-technical')
  const technicalTitle = node(technical, 'summary')
  const technicalRows = node(technical, 'dl')
  const actions = node(host, 'div', '', 'epic-actions')
  const status = node(host, 'p', '', 'epic-status')
  status.setAttribute('role', 'status')
  status.id = 'epic-status-' + crypto.randomUUID()
  input.setAttribute('aria-describedby', status.id)
  title.tabIndex = -1
  let api,
    state,
    busy = false,
    fresh = false
  let checkButton
  const say = (message, error = false) => {
    status.textContent = message
    status.toggleAttribute('data-error', error)
  }
  // A proof upgrade for the same credit does not change the wallet balance.
  const updateState = (next) => {
    const previousCredit = state?.credit ?? state?.provisionalCredit
    const nextCredit = next?.credit ?? next?.provisionalCredit
    const changed =
      (next?.marker && next.marker !== state?.marker) ||
      (next?.paid && next.paid !== state?.paid) ||
      (nextCredit && nextCredit !== previousCredit)
    state = next
    if (changed) options.onBalanceChange?.()
  }
  const sync = () => {
    const done = issuer ? (state?.credit ?? state?.provisionalCredit) : state?.paid
    const pending = issuer && !done && state?.submitted
    const issued = issuer && state?.marker
    const showing = !fresh && (issued || done)
    const resuming = state && !done && !showing
    form.hidden = Boolean(showing)
    details.hidden = !showing
    details.replaceChildren()
    technical.hidden = true
    technicalRows.replaceChildren()
    actions.replaceChildren()
    checkButton = undefined
    const technicalDetail = (label, value) => {
      technical.hidden = false
      technicalTitle.textContent = label
      detail(technicalRows, label, value, true)
    }
    host.dataset.phase = showing ? (done ? 'complete' : pending ? 'pending' : 'issued') : 'form'
    const add = (text, fn, primary = false) => {
      const b = button(actions, text, primary)
      b.onclick = () => run(fn)
      return b
    }
    let heading = issuer ? 'Issue a fixed-key invoice' : 'Pay a fixed-key invoice'
    let description = issuer
      ? 'Request a one-time payment into this profile. Your wallet pays the issuance costs.'
      : 'Paste the issuer’s code to review the recipient, amount and fee.'
    if (showing && done) {
      heading = issuer ? 'Payment received' : 'Payment submitted'
      description = issuer
        ? 'Your wallet verified and recorded this payment.'
        : 'The recipient can verify and receive this payment now.'
    } else if (showing && pending) {
      heading = 'Payment detected'
      description = 'Checking the transaction against this invoice.'
    } else if (showing) {
      heading = 'Invoice ready to share'
      description = 'Share this code with the payer. This screen checks for payment automatically.'
    } else if (resuming) {
      description = issuer
        ? 'Continue issuing this invoice with the same amount.'
        : 'Continue the saved payment. A previously approved payment can be submitted now.'
    }
    title.textContent = heading
    hint.textContent = description
    if (showing) {
      if (Number.isSafeInteger(state.amount))
        detail(details, issuer ? 'Invoice amount' : 'Amount paid', sats(state.amount))
      if (pending) {
        technicalDetail('Settlement transaction ID', state.submitted)
      } else if (issued && !done) {
        const code = detail(details, 'Invoice code', state.code, true)
        if (state.recipient) technicalDetail('Receiving key', state.recipient)
        const copy = button(actions, 'Copy invoice code', true)
        copy.onclick = async () => {
          try {
            await navigator.clipboard.writeText(code.textContent)
            if (code.isConnected) say('Invoice code copied.')
          } catch {
            if (!code.isConnected) return
            const range = document.createRange()
            range.selectNodeContents(code)
            const selection = window.getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            say('Invoice code selected. Use your system Copy command to share it.')
          }
        }
      }
      if (issued && !done)
        checkButton = add(
          'Check payment',
          async () => {
            await api.receive()
            return ''
          },
          Boolean(pending)
        )
      if (done) {
        technicalDetail(issuer ? 'Credited output' : 'Transaction ID', done)
        if (issuer)
          detail(technicalRows, 'Block inclusion', state.credit ? 'Confirmed' : 'Unconfirmed')
        add(
          issuer ? 'New invoice' : 'Pay another invoice',
          async () => {
            fresh = true
            input.value = ''
            return ''
          },
          true
        )
      }
    } else {
      if (resuming) {
        input.value = issuer ? String(state.amount) : state.code
        primary.textContent = issuer ? 'Resume invoice' : 'Resume payment'
      } else primary.textContent = issuer ? 'Review invoice' : 'Review payment'
      input.readOnly = Boolean(resuming)
      if (fresh && done)
        add('Back to receipt', async () => {
          fresh = false
          return ''
        })
    }
    for (const b of host.querySelectorAll('button')) b.disabled = busy
    input.disabled = busy
  }
  async function run(fn, progress = 'Checking wallet…') {
    if (busy || !current()) return
    const restoreFocus = host.contains(document.activeElement)
    busy = true
    for (const b of host.querySelectorAll('button')) b.disabled = true
    input.disabled = true
    say(progress)
    let release
    try {
      release = options.beginOperation()
      api ??= await openAccount({ ...options, isCurrent: current })
      if (!current()) return
      const message = await fn()
      if (current()) say(message)
    } catch (e) {
      if (current()) {
        const message = explainFailure(e, issuer)
        if (message === 'No payment detected yet.') {
          say('No payment detected yet. This screen will keep checking.')
        } else if (message === 'Waiting for verified confirmation.') {
          say('Checking payment evidence. Try again shortly.')
        } else say(message, message !== 'Payment cancelled.')
      }
    } finally {
      release?.()
      busy = false
      if (current()) {
        updateState(api?.read())
        sync()
        if (restoreFocus && document.activeElement === document.body) {
          if (!form.hidden) input.focus({ preventScroll: true })
          else title.focus({ preventScroll: true })
        }
        scheduleCheck()
      }
    }
  }
  // Only the visible Receive panel follows an outstanding invoice. Manual checks
  // and approval dialogs retain control of focus and the wallet-operation lock.
  let timer,
    polling = false
  function scheduleCheck(refreshReceipt = false) {
    clearTimeout(timer)
    if (current() && issuer && state?.marker && !state.credit && !fresh && !document.hidden)
      timer = setTimeout(checkInBackground, refreshReceipt && state.provisionalCredit ? 0 : 30000)
  }
  async function checkInBackground() {
    if (!current() || document.hidden || !state?.marker || state.credit) return
    if (busy || polling || fresh) return scheduleCheck()
    polling = true
    const marker = state.marker
    const refreshing = checkButton
    if (refreshing) {
      refreshing.disabled = true
      refreshing.textContent = 'Checking payment…'
    }
    let release
    try {
      release = options.beginOperation()
      const next = await api.receive()
      if (
        current() &&
        !busy &&
        !fresh &&
        state?.marker === marker &&
        next.marker === marker &&
        (next.credit !== state.credit ||
          next.submitted !== state.submitted ||
          next.provisionalCredit !== state.provisionalCredit)
      ) {
        updateState(next)
        sync()
        say(next.credit || next.provisionalCredit ? '' : 'Checking payment evidence.')
      }
    } catch (error) {
      if (current() && !busy && !fresh && error?.message !== 'No payment detected yet.')
        say(
          state?.provisionalCredit
            ? 'Receipt status could not be refreshed. The recorded output is available in Activity.'
            : 'Could not verify the payment yet. This screen will retry.'
        )
    } finally {
      release?.()
      polling = false
      if (refreshing?.isConnected) {
        refreshing.textContent = 'Check payment'
        refreshing.disabled = false
      }
      scheduleCheck()
    }
  }
  document.addEventListener('visibilitychange', () => scheduleCheck(true), { signal })
  input.oninput = () => {
    say('')
    input.removeAttribute('aria-invalid')
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const text = input.value.trim()
    const amount = Number(text)
    if (
      issuer
        ? !/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(amount) || amount > 2100000000000000
        : !validCode(text)
    ) {
      say(
        issuer
          ? 'Enter a positive whole number of satoshis.'
          : 'Paste the complete epic-unsafe: invoice code.',
        true
      )
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return
    }
    void run(
      async () => {
        if (issuer) {
          const ok = await review(
            host,
            signal,
            'Issue this invoice?',
            [
              ['Invoice amount', sats(amount)],
              ['Network', network]
            ],
            'This wallet pays for the 1-sat marker, a wallet reference and transaction fees. The published invoice cannot be cancelled.',
            'Issue invoice'
          )
          if (!ok || !current()) return 'Issuance cancelled.'
          // Creating the marker and reference spends wallet funds, too.
          if (options.confirmIssuance) {
            const authorized = await options.confirmIssuance()
            if (!current() || authorized !== true) return 'Issuance cancelled.'
          }
          say('Issuing invoice…')
          await api.issue(amount)
        } else {
          const lastPayment = api.read()?.paid
          const payment = await api.pay(text, async (terms) => {
            const approved = await review(
              host,
              signal,
              'Pay this invoice?',
              [
                ['Invoice amount', sats(terms.amount)],
                ['Network fee', sats(terms.fee)],
                ...(terms.storageFee ? [['Storage fee', sats(terms.storageFee)]] : []),
                ['Wallet debit', sats(terms.debit)],
                ['Receiving key', terms.recipient, true],
                ['Invoice marker', terms.marker + '.0', true]
              ],
              'Compare the receiving key with the issuer. The invoice marker contributes 1 sat to the payment.',
              'Pay invoice'
            )
            if (!approved || !current()) return false
            if (options.confirmPayment) {
              const authorized = await options.confirmPayment({ satoshis: terms.amount })
              if (!current() || authorized !== true) return false
            }
            say('Submitting payment…')
            return true
          })
          if (lastPayment && lastPayment === payment?.paid) {
            fresh = false
            return 'Already submitted. This is your original receipt.'
          }
        }
        fresh = false
        return ''
      },
      issuer ? 'Preparing invoice review…' : 'Checking invoice and fees…'
    )
  }
  sync()
  void run(async () => {
    state = api.read()
    if (!issuer && state?.code) input.value = state.code
    return ''
  }).then(() => {
    // Reconcile a saved receipt on return without blocking the panel or
    // reporting another balance change for the same output.
    if (current() && state?.provisionalCredit) scheduleCheck(true)
  })
  return () => {
    clearTimeout(timer)
    controller.abort()
    host.remove()
  }
}
