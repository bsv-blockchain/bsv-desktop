import { createHash } from 'node:crypto';

// Included only in the QA package. A renderer cannot choose a URL, method,
// credentials or headers other than the submit topic list.
const endpoints = new Map([
  ['/color-ttn/submit', 'http://127.0.0.1:33281/submit'],
  ['/color-ttn/lookup', 'http://127.0.0.1:33281/lookup'],
  ...['lookup', 'issue', 'settle', 'status'].map(
    name => ['/epic-color-ttn/' + name, 'http://127.0.0.1:33282/' + name] as const
  )
]);

export function bridgeRequest(route: string, body: unknown, topics?: string) {
  const url = endpoints.get(route);
  if (!url) throw Error('Unsupported TTN route.');
  const submit = route === '/color-ttn/submit';
  const headers: Record<string, string> = { 'Content-Type': submit ? 'application/octet-stream' : 'application/json' };
  if (submit) {
    if (!(body instanceof Uint8Array) || !body.length || body.length > 2097152 ||
        typeof topics !== 'string' || topics.length > 8192) throw Error('Invalid TTN submission.');
    const parsed = JSON.parse(topics);
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every(
      item => typeof item === 'string' && /^tm_color(?:_[a-f0-9]{64}_0)?$/.test(item)
    )) throw Error('Unexpected TTN topic.');
    headers['X-Topics'] = JSON.stringify(parsed);
    return { url, headers, body };
  }
  if (typeof body !== 'string' || Buffer.byteLength(body) > 3145728 || topics !== undefined)
    throw Error('Invalid TTN request.');
  return { url, headers, body };
}

// The renderer cannot read the non-exposed Date header. Bound both data and
// request volume here. No customer-configured URLs, caller-specified paths or
// raw provider records cross the QA-only IPC boundary.
interface Deposit {
  txid: string; index: number; amount: number; script: string; height: number;
  tip: number; hash: string;
}

async function readFresh(url: string, request: typeof fetch, signal: AbortSignal) {
  const sent = Date.now();
  const response = await request(url, {
    method: 'GET', signal, redirect: 'error', credentials: 'omit',
    headers: {'Cache-Control': 'no-cache, no-store', Accept: 'application/json'},
  });
  const date = Date.parse(response.headers.get('date') ?? '');
  if (response.status !== 200 || response.redirected || !response.body ||
      !(date >= sent - 1000 && date <= Date.now() + 1000) ||
      (response.headers.get('age') ?? '0') !== '0') {
    await response.body?.cancel();
    throw Error('No current answer.');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 256 * 1024) throw Error('TTN response too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Use the same script endpoint as Wallet Toolbox. Its normalized result
// cannot distinguish an omitted pending-spend flag from an explicit false.
export function createDepositReader(request: typeof fetch, base: string) {
  let busy = false;
  let starts: number[] = [];
  const digest = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  return async (coin: Deposit): Promise<boolean> => {
    const now = Date.now();
    starts = starts.filter(at => now - at < 60_000);
    if (busy || starts.length >= 6 || !coin ||
        !digest(coin.txid) || !digest(coin.hash) ||
        typeof coin.script !== 'string' || !/^76a914[a-f0-9]{40}88ac$/.test(coin.script) ||
        !Number.isSafeInteger(coin.amount) || coin.amount <= 0 ||
        !Number.isSafeInteger(coin.index) || coin.index < 0 || coin.index > 0xffffffff ||
        !Number.isSafeInteger(coin.height) || coin.height <= 0 ||
        !Number.isSafeInteger(coin.tip) || coin.tip < coin.height) return false;
    starts.push(now);
    busy = true;
    try {
      const signal = AbortSignal.timeout(12_000);
      const tip = async () => {
        const info = await readFresh(base + '/chain/info', request, signal);
        return info.chain === 'teratestnet' && info.blocks === coin.tip && info.bestblockhash === coin.hash;
      };
      if (!(await tip())) return false;
      const script = createHash('sha256').update(coin.script, 'hex').digest().reverse().toString('hex');
      const data = await readFresh(base + '/script/' + script + '/unspent/all', request, signal);
      if (data.script !== script || !Array.isArray(data.result)) return false;
      const rows = data.result.filter((r: {tx_hash: string; tx_pos: number}) =>
        r.tx_hash.toLowerCase() === coin.txid && Number(r.tx_pos) === coin.index);
      const [out] = rows;
      return rows.length === 1 && out.tx_hash === coin.txid && out.tx_pos === coin.index &&
        out.status === 'confirmed' && out.height === coin.height && out.value === coin.amount &&
        (out.hex === undefined || out.hex === coin.script) && out.isSpentInMempoolTx === false &&
        await tip() && !signal.aborted && Date.now() >= now && Date.now() - now <= 12_000;
    } catch {
      return false;
    } finally {
      busy = false;
    }
  };
}
