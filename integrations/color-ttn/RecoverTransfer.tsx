import { useRef, useState } from 'react';
import { Utils, type WalletInterface } from '@bsv/sdk';
import type { ColorOverlayProvider } from '@bsv/color-permission-module';
import { recoverTransfers, type Receipt } from './receipt';
import { checkedIdentity } from './actions';

type Props = {
  wallet: WalletInterface;
  identity: string;
  origin: string;
  provider: ColorOverlayProvider;
  beginOperation?: () => () => void;
};

export default function RecoverTransfer({
  wallet,
  identity,
  origin,
  provider,
  beginOperation,
}: Props) {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [records, setRecords] = useState<Receipt[]>();
  const [unresolved, setUnresolved] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function run(mode: 'refresh' | 'download' | 'copy' | 'retry', entry?: Receipt) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    let release: (() => void) | undefined;
    try {
      release = beginOperation?.();
      if ((await checkedIdentity(wallet)) !== identity) throw Error();
      const recovery = recoverTransfers(wallet, identity, origin, provider);
      if (entry && mode === 'retry') {
        await recovery.retry(entry.key);
        setNotice('Resubmitted the original transaction. Refresh to check its status.');
      } else if (entry) {
        const file = await recovery.file(entry.key);
        if (mode === 'copy') {
          await navigator.clipboard.writeText(file);
          setNotice(
            'Private receipt copied. Share only with the recipient and clear the clipboard after use.'
          );
        } else {
          const name = 'transfer-' + entry.txid.slice(0, 12) + '.1color';
          const saved = await window.electronAPI.saveFile(name, Utils.toArray(file, 'utf8'));
          if (saved.canceled) return;
          if (!saved.success) throw Error();
          setNotice('Private receipt saved. Share only with the recipient.');
        }
        return;
      }
      const list = await recovery.list();
      setRecords(list.receipts);
      setUnresolved(list.unresolved);
    } catch {
      setError(
        'Could not verify or complete recovery. Check Activity and refresh. Do not send again.'
      );
    } finally {
      release?.();
      active.current = false;
      setBusy(false);
    }
  }

  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && !records) void run('refresh');
      }}
    >
      <summary style={{ cursor: 'pointer' }}>Recover transfer</summary>
      <div className="ctresult" aria-busy={busy}>
        <small>
          Token Studio · TTN. Retrieve the original receipt without signing another transaction.
        </small>
        <button type="button" disabled={busy} onClick={() => void run('refresh')}>
          {busy ? 'Checking…' : 'Refresh transfers'}
        </button>
        {error && <small role="alert">{error}</small>}
        {notice && <small role="status">{notice}</small>}
        {unresolved > 0 && (
          <small role="alert">
            {unresolved} unverified. Check Activity before taking further action.
          </small>
        )}
        {!records?.length && records && !unresolved && (
          <small>No saved transfers for this profile.</small>
        )}
        {records?.map((row) => (
          <div className="ctresult" key={row.key}>
            <strong>{row.units} units · TTN</strong>
            <small>
              {new Date(row.time).toLocaleString()} · {row.fee} sats network fee
            </small>
            <small>
              Recipient
              <br />
              <code>{row.recipient}</code>
            </small>
            <small>
              Asset
              <br />
              <code>{row.id}</code>
            </small>
            <small>
              Transaction ID
              <br />
              <code>{row.txid}</code>
            </small>
            {row.status === 'ready' ? (
              <>
                <small>Receipt ready. Keep the file and its contents private.</small>
                <div className="ctr">
                  <button
                    type="button"
                    disabled={busy}
                    className="cta"
                    onClick={() => void run('download', row)}
                  >
                    Save .1color
                  </button>
                  <button type="button" disabled={busy} onClick={() => void run('copy', row)}>
                    Copy private receipt
                  </button>
                </div>
              </>
            ) : row.status === 'held' ? (
              <>
                <small role="alert">
                  Held for overlay admission. Retry submits the original transaction with no new
                  signature.
                </small>
                <button type="button" disabled={busy} onClick={() => void run('retry', row)}>
                  Retry original transfer
                </button>
              </>
            ) : (
              <small>Signed. Refresh after the wallet verifies broadcast. Do not send again.</small>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
