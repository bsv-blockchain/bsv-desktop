import { useEffect, useRef, useState } from 'react';
import type { WalletInterface } from '@bsv/sdk';
import {
  checkedIdentity,
  resumeHeld,
  UnverifiedReview,
  TransferFundingError,
  holdings,
  issueOrSend,
  isTransferCancellation,
  transferAmountError,
  parseTransfer,
  receive,
  type Holding,
  type Transfer,
} from './actions';
import { canImportDeposit, reviewDeposit } from './receiptImport';
import { issuanceRecovery } from './deployments';
import RecoverTransfer from './RecoverTransfer';
import { studioHost } from './bridge';
import { createColorProvider } from './provider';

type Props = {
  account?: {wallet: WalletInterface; identity: string};
  wallet: WalletInterface;
  overlayUrl: string;
  fetcher?: typeof fetch;
  beginOperation?: () => () => void;
};

const modes = ['Issue', 'Send', 'Receive'] as const;
type Mode = (typeof modes)[number];

function quantity(units: bigint) {
  return units.toLocaleString() + (units === 1n ? ' unit' : ' units');
}

function short(value: string) {
  return value.slice(0, 10) + '…' + value.slice(-7);
}

// Reveal the result in short windows without moving focus away from the form.
function showAlert(node: HTMLDivElement | null) {
  node?.scrollIntoView?.({ block: 'nearest' });
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState('');
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    input.current?.select();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
    } catch {
      setCopied('manual');
    }
  }
  return (
    <div>
      <label>
        {label}
        <div className="ctr">
          <input
            ref={input}
            aria-label={label}
            readOnly
            value={value}
            onFocus={(e) => e.target.select()}
          />
          <button type="button" aria-label={'Copy ' + label.toLowerCase()} onClick={copy}>
            {copied === value ? 'Copied' : 'Copy'}
          </button>
        </div>
      </label>
      {copied === 'manual' && <small role="status">Press ⌘C to copy the selected text.</small>}
    </div>
  );
}

export default function ColorPanel({ wallet, account, overlayUrl, fetcher, beginOperation }: Props) {
  const [key, setKey] = useState('');
  const [deposit, setDeposit] = useState<Awaited<ReturnType<typeof reviewDeposit>>>();
  const [imported, setImported] = useState('');
  const [depositError, setDepositError] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const [assets, setAssets] = useState<Holding[]>([]);
  const [selected, setSelected] = useState('');
  const [mode, setMode] = useState<Mode>('Issue');
  const [supply, setSupply] = useState('100');
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  const [code, setCode] = useState('');
  const [receipt, setReceipt] = useState<Transfer & { title: string }>();
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [receiver, setReceiver] = useState('');
  const [signedFile, setSignedFile] = useState<File>();
  const [blocked, setBlocked] = useState(false);
  const [paused, setPaused] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const confirmation = useRef<HTMLDivElement>(null);
  const focused = useRef<typeof receipt>(undefined);
  useEffect(() => {
    if (busy || focused.current === receipt) return;
    focused.current = receipt;
    if (!receipt || !confirmation.current) return;
    confirmation.current.focus({ preventScroll: true });
    confirmation.current.scrollIntoView({ block: 'start' });
  }, [receipt, busy]);
  const lock = useRef(false);
  const holding = assets.find((a) => a.id === selected) ?? assets[0];
  const amountError = mode === 'Send' && holding && amount
    ? transferAmountError(amount, holding.units)
    : undefined;
  const transferPause = mode === 'Send' && holding ? paused[holding.id] : undefined;

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setCancelled(false);
    setError('');
    let release: undefined | (() => void);
    try {
      release = beginOperation?.();
      await action();
    } catch (cause) {
      if (cause instanceof TransferFundingError && holding) {
        setPaused((current) => ({ ...current, [holding.id]: cause.message }));
        return;
      }
      if (cause instanceof UnverifiedReview) {
        setBlocked(true);
        setReceipt(undefined);
      }
      if (action === submit && isTransferCancellation(cause)) {
        setCancelled(true);
        return;
      }
      setError(cause instanceof Error ? cause.message : 'Could not finish the TTN operation.');
    } finally {
      lock.current = false;
      setBusy(false);
      release?.();
    }
  }

  async function checkDeposit(action: () => Promise<void>) {
    setDepositError('');
    setDeposit(undefined);
    setImported('');
    await run(async () => {
      try {
        await action();
      } catch (cause) {
        setDepositError(cause instanceof Error ? cause.message : 'Check Activity before continuing.');
      }
    });
  }

  function recovery(current: string) {
    if (!account) return;
    const host = issuanceRecovery(account.wallet);
    if (!host || current !== account.identity) {
      throw Error('Reopen the issuing TTN profile and connect again.');
    }
    return host;
  }

  async function finish(txid: string) {
    const current = await checkedIdentity(wallet);
    const host = recovery(current);
    if (!host || current !== key) throw Error('Return to the issuing TTN profile.');
    let result: Transfer;
    try {
      result = await host.finish(txid);
    } catch (cause) {
      if (cause instanceof Error && cause.message.includes('Check Activity')) throw cause;
      throw Error('Couldn’t verify your units. Refresh balance and check Activity. Do not issue again.');
    }
    setPending((list) => list.filter((id) => id !== txid));
    await showReceipt({ ...result, title: 'Issued' });
  }

  async function connect() {
    const current = await checkedIdentity(wallet);
    if (key && key !== current) {
      setDeposit(undefined);
      setImported('');
      setDepositError('');
      setKey('');
      setReceipt(undefined);
      setTo('');
      setAmount('');
      setCode('');
      setSelected('');
      setPaused({});
      setAssets([]);
    }
    setPending([]);
    const host = recovery(current);
    const saved = await host?.pending() ?? [];
    setPending(saved);
    setKey(current);
    setAssets([]);
    const list = await holdings(wallet);
    const ids = await host?.pending(list) ?? saved;
    setPending(ids);
    const available = list.filter(({ id }) => !ids.includes(id.slice(0, 64)));
    setAssets(available);
    if (holding?.id !== (available.find(a => a.id === selected) ?? available[0])?.id) setAmount('');
    if (!key && available.length) setMode('Send');
  }

  async function submit() {
    if (transferPause) return;
    setReceipt(undefined);
    const operator = createColorProvider(overlayUrl, fetcher);
    let result: Transfer;
    if (mode === 'Receive') {
      result = await receive(wallet, key, operator, code, true, account?.wallet);
      setCode('');
    } else if (mode === 'Send') {
      if (!holding) throw Error('Select an asset.');
      result = await issueOrSend(wallet, key, amount, { holding, recipient: to }, operator);
      setTo('');
      setAmount('');
    } else {
      try {
        result = await issueOrSend(wallet, key, supply, undefined, operator);
      } catch (cause) {
        const ids = await recovery(key)?.pending();
        if (!ids?.length) throw cause;
        setPending(ids);
        if (cause instanceof Error && cause.message.includes('session')) {
          throw Error('Keep this window open. The wallet could not save the signed issuance.');
        }
        return;
      }
    }
    const title = mode === 'Issue' ? 'Issued' : mode === 'Send' ? 'Transfer code ready ·'
      : result.alreadyReceived ? 'Already received' : 'Accepted';
    await showReceipt({ ...result, title });
  }

  async function showReceipt(result: Transfer & { title: string }) {
    setReceipt(result);
    if (result.pending || result.review) return;
    setSelected(result.id);
    setAssets([]);
    if (!result.alreadyReceived) setMode('Send');
    try {
      setAssets(await holdings(wallet));
    } catch {
      throw Error(
        'Receipt saved on screen. Refresh the balance instead of repeating the transaction.'
      );
    }
  }

  async function retry() {
    if (!receipt?.pending) return;
    if (key !== (await checkedIdentity(wallet))) throw Error('Return to the signing profile.');
    await receipt.pending.retry();
    await showReceipt({ ...receipt, pending: undefined });
  }

  function preview() {
    try {
      const details = parseTransfer(code);
      return (
        <small>
          Check {quantity(details.units)} of {short(details.id)} from {short(details.sender)}{' '}
          against the overlay.
        </small>
      );
    } catch {
      return null;
    }
  }

  return (
    <section className="cttn" aria-label="1Color on TTN" aria-busy={busy}>
      <style>{styles}</style>
      <div className="ctr">
        <strong>
          1Color <small>· TTN test assets</small>
        </strong>
        <button
          type="button"
          disabled={busy || blocked || !!receipt?.review || !!receipt?.pending}
          onClick={() => void run(connect)}
        >
          {key ? 'Refresh balance' : 'Connect wallet'}
        </button>
      </div>
      {studioHost && account && <RecoverTransfer
        key={account.identity}
        wallet={account.wallet}
        identity={account.identity}
        origin={studioHost}
        provider={createColorProvider(overlayUrl, fetcher)}
        beginOperation={beginOperation}
      />}
      {!key && (
        <small>
          Verify your TTN profile and view available tokens. This session uses a private test
          overlay.
        </small>
      )}
      {key && account && account.identity === key && canImportDeposit() && (
        <details>
          <summary>Import a TTN deposit receipt</summary>
          <p>Choose a receipt with proof of a deposit to your Get paid address. This won’t request more funds.</p>
          <label>
            Deposit receipt (.json)
            <input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              // Let the same receipt be chosen again after a missing or stale answer.
              event.target.value = '';
              void checkDeposit(async () => {
                if (file.size > 2 * 1024 * 1024) throw Error('Choose a JSON receipt up to 2 MB.');
                setDeposit(await reviewDeposit(account.wallet, key, await file.text()));
              });
            }}/>
          </label>
          {deposit && <div className="ctresult" role="status">
            <strong>Receipt verified · {deposit.amount.toLocaleString()} TTN sats</strong>
            <span>Get paid address · {deposit.date}</span>
            <small>{deposit.address}</small>
            <small>Transaction {deposit.txid} · output {deposit.outputIndex}</small>
            <button type="button" className="cta" disabled={busy} onClick={() => void checkDeposit(async () => {
              await deposit.importOnce();
              setImported('Added ' + deposit.amount.toLocaleString() + ' TTN sats to this wallet.');
            })}>Add to wallet</button>
          </div>}
          {depositError && <div role="alert">{depositError}</div>}
          {imported && <p role="status">{imported}</p>}
        </details>
      )}
      {key && pending.length > 0 && (
        <div className="ctresult" role="status">
          <strong>Already signed</strong>
          <span>Finish adding your units to this profile without paying again.</span>
          {pending.map((txid) => (
            <div className="ctr" key={txid}>
              <small title={txid}>{short(txid)}</small>
              <button type="button" className="cta" disabled={busy}
                aria-label={pending.length > 1 ? 'Finish issuance ' + short(txid) : undefined}
                onClick={() => void run(() => finish(txid))}>
                Finish issuance
              </button>
            </div>
          ))}
        </div>
      )}
      {key && !blocked && !receipt?.review && !receipt?.pending && (
        <>
          {(holding || !pending.length) && <div className="ctr">
            <strong>{holding ? quantity(holding.units) + ' in wallet' : 'No available units'}</strong>
            {assets.length > 1 && (
              <select
                aria-label="Choose asset"
                value={holding.id}
                disabled={busy}
                onChange={(e) => { setSelected(e.target.value); setAmount(''); setCancelled(false); }}
              >
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {short(a.id)}
                  </option>
                ))}
              </select>
            )}
          </div>}
          {holding && <CopyField label="Asset ID" value={holding.id} />}
          <div className="ctr" role="group" aria-label="Token actions">
            {modes.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                disabled={busy || (item === 'Send' && !holding) || (item === 'Issue' && !!pending.length)}
                onClick={() => {
                  if (item !== mode) setAmount('');
                  setCancelled(false);
                  setMode(item);
                  setError('');
                }}
              >
                {item}
              </button>
            ))}
          </div>
          {mode === 'Receive' ? (
            <>
              <CopyField label="Receiving key" value={key} />
              <label>
                Transfer code
                <textarea
                  autoComplete="off"
                  rows={2}
                  spellCheck={false}
                  maxLength={320}
                  value={code}
                  disabled={busy}
                  placeholder="Paste the sender’s TTN code"
                  onChange={(e) => { setCode(e.target.value); setCancelled(false); }}
                />
              </label>
              {preview()}
            </>
          ) : mode === 'Issue' ? pending.length ? null : (
            <>
              <label>
                Fixed supply
                <input
                  inputMode="numeric"
                  value={supply}
                  disabled={busy}
                  maxLength={9}
                  onChange={(e) => { setSupply(e.target.value); setCancelled(false); }}
                />
              </label>
              <small>
                You can’t increase this supply later. Review fees and the full wallet debit before approving.
              </small>
            </>
          ) : (
            holding && (
              <>
                <label>
                  Recipient
                  <input
                    spellCheck={false}
                    autoComplete="off"
                    value={to}
                    disabled={busy}
                    maxLength={66}
                    placeholder="Paste receiving key"
                    onChange={(e) => { setTo(e.target.value); setCancelled(false); }}
                  />
                </label>
                <label>
                  Units
                  <input
                    inputMode="numeric"
                    value={amount}
                    disabled={busy}
                    aria-invalid={!!amountError}
                    aria-describedby={amountError ? 'ttn-units-error' : undefined}
                    onChange={(e) => { setAmount(e.target.value); setCancelled(false); }}
                  />
                </label>
                {amountError && <small id="ttn-units-error" role="status">{amountError}</small>}
                <small>
                  After approval, share the transfer code privately with the recipient. TTN fees
                  apply.
                </small>
              </>
            )
          )}
          {cancelled && <div role="status">Request cancelled.</div>}
          {transferPause && <div ref={showAlert} key={transferPause} role="alert">{transferPause}</div>}
          {(mode !== 'Send' || holding) && (mode !== 'Issue' || !pending.length) && (
            <button
              className="cta"
              type="button"
              disabled={
                busy || !!transferPause || (mode === 'Receive' ? !code : mode === 'Send' ? !to || !amount || !!amountError : !supply)
              }
              onClick={() => void run(submit)}
            >
              {mode === 'Receive'
                ? 'Add to wallet'
                : mode === 'Issue'
                  ? 'Review issuance'
                  : 'Review transfer'}
            </button>
          )}
        </>
      )}
      {key && !receipt?.pending && (
        <details>
          <summary>Recover a transfer from a file</summary>
          <p>
            Use the original receipt and signed BEEF to submit a held transaction. This never signs
            a second payment.
          </p>
          <label>
            Original transfer code
            <textarea
              autoComplete="off"
              spellCheck={false}
              maxLength={320}
              disabled={busy}
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
            />
          </label>
          <label>
            Original recipient key
            <input
              autoComplete="off"
              spellCheck={false}
              maxLength={66}
              disabled={busy}
              value={receiver}
              onChange={(e) => setReceiver(e.target.value)}
            />
          </label>
          <label>
            Signed BEEF
            <input
              type="file"
              disabled={busy}
              onChange={(e) => setSignedFile(e.target.files?.[0])}
            />
          </label>
          <button
            type="button"
            disabled={busy || !signedFile || !receiver || !recoveryCode}
            onClick={() =>
              void run(async () => {
                if (!signedFile || signedFile.size > 2_097_152)
                  throw Error('Select a signed BEEF up to 2 MiB.');
                const bytes = Array.from(new Uint8Array(await signedFile.arrayBuffer()));
                const result = await resumeHeld(
                  wallet,
                  key,
                  createColorProvider(overlayUrl, fetcher),
                  recoveryCode.trim(),
                  receiver.trim(),
                  bytes
                );
                setRecoveryCode('');
                setReceiver('');
                setSignedFile(undefined);
                setBlocked(false);
                await showReceipt({ ...result, title: 'Submitted' });
              })
            }
          >
            Submit original transfer
          </button>
        </details>
      )}
      {busy && <small role="status">Checking the wallet and overlay. Keep this screen open.</small>}
      {error && <div ref={showAlert} key={error} role="alert">{error}</div>}
      {receipt && (
        <div className="ctresult" role="status" ref={confirmation} tabIndex={-1}>
          <strong>
            {receipt.review ? 'Review required for' : receipt.pending ? 'Signed' : receipt.title}{' '}
            {quantity(receipt.units)} · {short(receipt.id)}
          </strong>
          {receipt.alreadyReceived && <small>No units were added this time.</small>}
          {receipt.review && (
            <small role="alert">
              The wallet signed this transaction but could not verify broadcast. Do not send again.
              Keep the receipt private and reconcile the transaction in Activity before sharing.
            </small>
          )}
          {receipt.pending && (
            <>
              <small role="alert">
                {receipt.pending.message} Keep this screen open. The wallet signed the transaction.
                Retry sends the same bytes to the overlay without another debit.
              </small>
              <button type="button" disabled={busy} onClick={() => void run(retry)}>
                Retry overlay submission
              </button>
            </>
          )}
          {receipt.code && (!studioHost || (!receipt.review && !receipt.pending)) && (
            <>
              {!receipt.review && !receipt.pending && (
                <small>
                  Share this code privately. The recipient adds it under Receive.
                  {studioHost && ' You can find it later under Recover transfer.'}
                </small>
              )}
              <CopyField
                label={
                  receipt.review || receipt.pending
                    ? 'Private recovery code'
                    : 'Transfer code to share'
                }
                value={receipt.code}
              />
            </>
          )}
          <CopyField label="Transaction ID" value={receipt.txid} />
        </div>
      )}
    </section>
  );
}

const styles = `
.cttn { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; padding:20px; border-radius:18px;
  border:1px solid #8a97ad55; margin:16px 0; font:500 15px/1.45 system-ui; overflow-wrap:anywhere }
.cttn .ctr { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap }
.cttn strong { font-size:17px }
.cttn small { font-size:13px; opacity:.85 }
.cttn label { display:grid; gap:6px; font-size:13px; min-width:0; font-weight:600 }
.cttn :is(input,textarea,select,button) { background:#8a97ad14; color:inherit; padding:10px 12px;
  border:1px solid #8a97ad66; border-radius:10px; font:inherit; min-width:0; box-sizing:border-box }
.cttn :is(input,textarea) { width:100%; font-size:15px; font-weight:400 }
.cttn :is(input,textarea)::placeholder { color:inherit; opacity:.75 }
.cttn input[readonly] { flex:1; font:13px ui-monospace,monospace }
.cttn button { min-height:44px; cursor:pointer; font-size:14px; font-weight:600 }
.cttn button[aria-pressed] { flex:1 0 auto; white-space:nowrap }
.cttn .ctresult:focus-visible { outline:2px solid currentColor; outline-offset:3px }
.cttn button[aria-pressed=true],.cttn .cta { background:#3160bd; color:white }
.cttn button:disabled { opacity:.55; cursor:default }
.cttn button:enabled:hover { box-shadow:inset 0 0 0 1px currentColor }
.cttn .ctresult { display:grid; gap:10px; padding-top:14px; border-top:1px solid #8a97ad55 }
.cttn [role=alert] { padding:8px 12px; border-left:3px solid #e17946; background:#e179461c }
`;
