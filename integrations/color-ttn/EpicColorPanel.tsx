import { useRef, useState } from 'react';
import {
  issuanceLimit,
  connectInvoice,
  type Host,
  type Summary,
  type Session,
  type Command,
} from './epicColor.mjs';
import { createColorProvider } from './provider';
import { formatUnits } from './actions';
import {
  confirmInvoiceAsset,
  invoiceAsset,
  invoiceInventory,
  type InvoiceInventory,
} from './invoiceAsset';

const action: Record<string, [Command, string]> = {
  requested: ['review', 'Review invoice'],
  ready: ['issue', 'Issue invoice'],
  issuing: ['issue', 'Resume issuance'],
  issued: ['collect', 'Check payment'],
  authorized: ['collect', 'Check payment'],
  crediting: ['collect', 'Check receipt'],
  review: ['pay', 'Prepare payment'],
  proposed: ['finish', 'Pay 29 units'],
  signed: ['deliver', 'Deliver signed receipt'],
};
const copy: Record<string, string> = {
  requested: 'Request sent. Review the sealed invoice once BSV Desktop issues it.',
  ready: 'Check the payer and asset before issuing this invoice.',
  issuing: 'Resume to check the original invoice. Completed steps are skipped.',
  issued:
    'Invoice issued. Once the payer prepares payment, check it to authorize the exact transfer.',
  authorized: 'Payment authorized. The payer can now sign the transfer.',
  crediting: 'Check the original receipt to finish. No second payment is needed.',
  review: 'Signature and terms verified. Review your TTN fees before signing.',
  proposed: 'Ask BSV Desktop to check the payment. Continue once it shows Payment authorized.',
  signing: 'Signing started. Reconcile this action in Activity before doing anything else.',
  signed: 'Payment signed. Deliver the original receipt without paying again.',
  credited: 'Payment received. Your wallet recorded 29 units.',
  paid: 'Payment sent. BSV Desktop can collect the 29 units now.',
};
export default function EpicColorPanel(host: Host) {
  const session = useRef<Session | undefined>(undefined);
  const active = useRef(false);
  const [view, setView] = useState<Summary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [inventory, setInventory] = useState<InvoiceInventory>();
  const choices = inventory?.assets;
  const [selected, setSelected] = useState('');
  const issuer = host.role === 'issuer';
  const stage = view?.stage || 'start';
  const [command, label] =
    action[stage] ?? (issuer ? ['request', 'Review request'] : ['introduce', 'Request invoice']);
  const reviewLabel =
    issuer && error && command === 'issue'
      ? stage === 'ready' ? 'Review again' : 'Review original invoice'
      : label;
  async function run() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    let stop: (() => void) | undefined;
    try {
      stop = host.beginOperation?.();
      if (!session.current) {
        const snapshot =
          inventory ??
          (await invoiceInventory(host.colorWallet, issuer ? localStorage : undefined));
        const asset = invoiceAsset(snapshot.assets, selected);
        if (!asset) {
          setInventory(snapshot);
          return;
        }
        const provider = createColorProvider(host.overlayUrl, host.fetcher);
        if (inventory) await confirmInvoiceAsset(snapshot, host.colorWallet, asset, provider);
        // connectInvoice independently checks the current TTN chain and profile.
        const connected = await connectInvoice(host, provider, asset);
        if (snapshot.identity !== connected.summary().id) throw Error('Wallet profile mismatch.');
        if (snapshot.recoveries.has(asset) && connected.summary().stage !== 'crediting')
          throw Error('This receipt changed. Connect again to review it.');
        session.current = connected;
        setInventory(undefined);
      } else {
        const held = session.current;
        await navigator.locks.request(
          'epic-ttn-' + held.summary().id,
          { ifAvailable: true },
          async (lock) => {
            if (!lock) throw Error('Finish the open wallet action first.');
            await held[command](key.trim());
          }
        );
      }
    } catch (e) {
      setInventory(undefined);
      setSelected('');
      setError(e instanceof Error ? e.message : 'Unable to verify this step. Check Activity.');
    } finally {
      setView(session.current?.summary());
      stop?.();
      active.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="epic-color-test" aria-label="EPIC 1Color invoice" aria-busy={busy}>
      <style>{styles}</style>
      <div className="ec-head">
        <strong>{issuer ? 'Issue a 1Color invoice' : 'Pay a 1Color invoice'}</strong>
        <small>EPIC · TTN</small>
      </div>
      <div className="ec-amount">29 units</div>
      {!view && !!choices?.length ? (
        <label>
          Invoice asset
          <select
            disabled={busy}
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setError('');
            }}
          >
            <option value="">Select the shared asset</option>
            {choices.map(({ id, units }) => (
              <option key={id} value={id}>
                {inventory?.recoveries.has(id) ? 'Check receipt' : formatUnits(units)} ·{' '}
                {id.slice(0, 10)}…{id.slice(-8)}
              </option>
            ))}
          </select>
          {selected && <code>{selected}</code>}
        </label>
      ) : null}
      {!(issuer && error) && (
        <p role="status">
          {copy[stage] ??
            (!view
              ? choices?.length
                ? 'Choose the same asset in both wallets. Check the full ID before continuing.'
                : 'Connect your test wallet to verify the asset and identity.'
              : issuer
                ? 'Review the signed request from Metanet Client.'
                : 'Enter BSV Desktop’s receiving key to request a private invoice.')}
        </p>
      )}
      {view && (
        <details open={stage === 'start' || stage === 'review' || (stage === 'ready' && !error)}>
          <summary>Invoice details</summary>
          <dl>
            {[
              [issuer ? 'Payer' : 'Issuer', view.peer],
              ['Asset', view.asset],
              ...(['setup', 'registration', 'shortcut'] as const).map((leg) => [
                leg[0].toUpperCase() + leg.slice(1),
                view.issuance?.[leg] !== undefined ? view.issuance[leg] + ' TTN sats' : undefined,
              ]),
              ['Invoice code', view.code],
              ['Marker', view.marker],
              ['Payment', view.txid],
              [
                'Expires',
                view.expires ? new Date(view.expires * 1000).toLocaleString() : undefined,
              ],
            ].map(
              ([k, v]) =>
                v && (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                )
            )}
          </dl>
        </details>
      )}
      {view && !issuer && stage === 'start' && (
        <label>
          Issuer identity key
          <input
            spellCheck={false}
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            maxLength={66}
            disabled={busy}
          />
        </label>
      )}
      {issuer && !error && (stage === 'ready' || (stage === 'issuing' && !view?.issuance)) && (
        <p>
          <strong>Up to {issuanceLimit} TTN sats in total.</strong> Includes setup, registration, a
          wallet shortcut and fees.
        </p>
      )}
      {issuer && view?.issuanceTotal !== undefined && (
        <p>
          Invoice cost{stage === 'issuing' || view.checkingCost !== undefined ? ' so far' : ''} ·{' '}
          {view.issuanceTotal} TTN sats
          {stage === 'issuing' && view.checkingCost === undefined && !view.marker && !error && (
            <> · Up to {issuanceLimit - view.issuanceTotal} more, including fees</>
          )}
        </p>
      )}
      {issuer && view?.checkingCost !== undefined && (
        <p>Check Activity for a possible charge of {view.checkingCost} TTN sats. Do not pay again.</p>
      )}
      {view?.fee !== undefined && <p>Network and storage fees · {view.fee} TTN sats</p>}
      {stage === 'proposed' && view?.until && (
        <p>Sign by {new Date(view.until * 1000).toLocaleTimeString()}. Keep both wallets open.</p>
      )}
      {view?.indexPending && stage === 'issued' && (
        <p>
          The invoice is live. Keep this profile to collect it. The wallet shortcut may be missing.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {(stage === 'start' || action[stage]) && (
        <button
          type="button"
          aria-disabled={busy || undefined}
          disabled={
            (!view && !!choices?.length && !choices.some(({ id }) => id === selected)) ||
            (!!view && !issuer && stage === 'start' && key.trim().length !== 66)
          }
          onClick={() => void run()}
        >
          {busy
            ? 'Verifying…'
            : view
              ? reviewLabel
              : choices?.length
                ? 'Use this asset'
                : 'Connect to TTN'}
        </button>
      )}
    </section>
  );
}
const styles = `
.epic-color-test {display:grid; gap:14px; padding:20px; border:1px solid #8298bd52; border-radius:18px; margin-bottom:16px;min-width:0;overflow-wrap:anywhere;background:#7899cf09}
.epic-color-test .ec-head {display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}
.epic-color-test .ec-amount{font-size:26px;font-weight:650;line-height:1.25}
.epic-color-test :is(p,dl,dd){margin:0}
.epic-color-test :is(p,dt,small){opacity:.83;font-size:14px;line-height:1.5}
.epic-color-test dt{margin-top:12px}.epic-color-test dd{font:13px/1.55 ui-monospace,monospace}
.epic-color-test :is(button,input,select){font:inherit;border-radius:10px;padding:11px 14px}
.epic-color-test button{min-height:44px;background:#acc9ff;color:#112948;font-weight:600;border:none;cursor:pointer;justify-self:start}
.epic-color-test button:is(:disabled,[aria-disabled=true]){opacity:.6;cursor:default}
.epic-color-test :is(button,summary):focus-visible{outline:3px solid #5279bc;outline-offset:3px}
.epic-color-test code{display:block;margin-top:8px;font-size:13px}
.epic-color-test :is(input,select){display:block;width:100%;box-sizing:border-box;margin-top:6px;color:inherit;background:transparent;border:1px solid #8298bd88}
.epic-color-test summary{cursor:pointer;font-size:14px}
.epic-color-test [role=alert]{color:inherit;opacity:1;font-weight:600;border-inline-start:3px solid currentColor;padding-inline-start:10px}
`;
