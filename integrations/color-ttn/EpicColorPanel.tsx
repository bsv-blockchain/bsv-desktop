import { useRef, useState } from 'react';
import {
  connectInvoice,
  type Host,
  type Summary,
  type Session,
  type Command,
} from './epicColor.mjs';
import { createColorProvider } from './provider';
import { checkedIdentity, holdings } from './actions';

const action: Record<string, [Command, string]> = {
  requested: ['review', 'Review invoice'],
  ready: ['issue', 'Issue invoice'],
  issuing: ['issue', 'Resume issuance'],
  issued: ['collect', 'Check payment'],
  authorized: ['collect', 'Check payment'],
  review: ['pay', 'Prepare payment'],
  proposed: ['finish', 'Pay 29 units'],
  signed: ['deliver', 'Deliver signed receipt'],
};
const copy: Record<string, string> = {
  requested: 'Request sent. Review the sealed invoice once BSV Desktop issues it.',
  ready: 'Check the payer and asset. Issuance spends TTN test sats for the marker and fees.',
  issuing: 'Resume the original invoice. Check Activity if signing was interrupted.',
  issued:
    'Invoice issued. Once the payer prepares payment, check it to authorize the exact transfer.',
  authorized: 'Payment authorized. The payer can now sign the transfer.',
  review: 'Signature and terms verified. Review your TTN fees before signing.',
  proposed: 'Ask BSV Desktop to check the payment. Continue once it shows Payment authorized.',
  signing: 'Signing started. Reconcile this action in Activity before doing anything else.',
  signed: 'Your wallet signed this payment. Deliver the same receipt when the network sees it.',
  credited: 'Payment received. The 29 units are in your wallet.',
  paid: 'Payment sent. BSV Desktop can collect the 29 units now.',
};
export default function EpicColorPanel(host: Host) {
  const session = useRef<Session | undefined>(undefined);
  const active = useRef(false);
  const [view, setView] = useState<Summary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const issuer = host.role === 'issuer';
  const stage = view?.stage || 'start';
  const [command, label] =
    action[stage] ?? (issuer ? ['request', 'Review request'] : ['introduce', 'Request invoice']);
  async function run() {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    let stop: (() => void) | undefined;
    try {
      stop = host.beginOperation?.();
      if (!session.current) {
        const key = await checkedIdentity(host.colorWallet);
        const list = await holdings(host.colorWallet);
        if (list.length !== 1) throw Error('Use this trial’s single-asset TTN wallet.');
        session.current = await connectInvoice(
          host,
          createColorProvider(host.overlayUrl, host.fetcher),
          list[0].id
        );
        if (key !== session.current.summary().id) {
          session.current = undefined;
          throw Error('Wallet profile mismatch.');
        }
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
      <p role="status">
        {copy[stage] ??
          (!view
            ? 'Connect your test wallet to verify the asset and identity.'
            : issuer
              ? 'Review the signed request from Metanet Client.'
              : 'Enter BSV Desktop’s receiving key to request a private invoice.')}
      </p>
      {view && (
        <details open={stage === 'review' || stage === 'ready'}>
          <summary>Invoice details</summary>
          <dl>
            {[
              [issuer ? 'Payer' : 'Issuer', view.peer],
              ['Asset', view.asset],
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
      {view?.fee !== undefined && <p>Network and storage fees · {view.fee} TTN sats</p>}
      {stage === 'proposed' && view?.until && (
        <p>Sign by {new Date(view.until * 1000).toLocaleTimeString()}. Keep both wallets open.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {(stage === 'start' || action[stage]) && (
        <button
          type="button"
          disabled={busy || (!!view && !issuer && stage === 'start' && key.trim().length !== 66)}
          onClick={() => void run()}
        >
          {busy ? 'Verifying…' : !view ? 'Connect to TTN' : label}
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
.epic-color-test button,.epic-color-test input{font:inherit;border-radius:10px;padding:11px 14px}
.epic-color-test button{background:#acc9ff;color:#112948;font-weight:600;border:none;cursor:pointer;justify-self:start}
.epic-color-test button:disabled{opacity:.6;cursor:default}
.epic-color-test input{display:block;width:100%;box-sizing:border-box;margin-top:6px;color:inherit;background:transparent;border:1px solid #8298bd88}
.epic-color-test summary{cursor:pointer;font-size:14px}
.epic-color-test [role=alert]{color:#ffb895}
`;
