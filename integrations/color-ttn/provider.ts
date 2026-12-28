import { colorFetch } from './bridge';
import type { ColorOverlayProvider } from '@bsv/color-permission-module';
import { Transaction, type LookupAnswer, type STEAK } from '@bsv/sdk';

// A signed transfer may still need overlay admission or a wallet guard release.
// Keep the original BEEF in memory to retry without a second wallet action.
export class PendingAdmission extends Error {
  constructor(
    readonly beef: number[],
    readonly retry: () => Promise<void>,
    reason: unknown
  ) {
    super(reason instanceof Error ? reason.message : 'The TTN overlay is unavailable.');
  }
}

// Development-only. The desktop host controls the bridge, never the sender.
export function createColorProvider(
  overlayUrl: string,
  fetcher: typeof fetch = colorFetch
): ColorOverlayProvider {
  if (overlayUrl !== '/color-ttn') throw Error('Select the local TTN 1Color bridge.');

  async function post(path: string, headers: Record<string, string>, body: BodyInit) {
    const response = await fetcher(overlayUrl + path, {
      method: 'POST',
      headers,
      body,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw Error(`TTN overlay declined ${path} (HTTP ${response.status}).`);
    return response.json();
  }

  async function lookup(type: string, assetId: string, outpoints: string[]): Promise<LookupAnswer> {
    const result: LookupAnswer = await post(
      '/lookup',
      { 'Content-Type': 'application/json' },
      JSON.stringify({
        service: 'ls_color_' + assetId,
        query: { type, version: 1, assetId, topic: 'tm_color_' + assetId, outpoints },
      })
    );
    if (result?.type !== 'output-list' || !Array.isArray(result.outputs)) {
      throw Error('The overlay returned an invalid list of outputs.');
    }
    const wanted = new Set(outpoints);
    for (const { beef, txid, outputIndex } of result.outputs) {
      const tx = Transaction.fromBEEF(beef, txid);
      if (
        !Number.isSafeInteger(outputIndex) ||
        !tx.outputs[outputIndex] ||
        !wanted.delete(tx.id('hex') + '.' + outputIndex)
      ) {
        throw Error('The overlay returned an unexpected output.');
      }
    }
    return result;
  }

  return {
    admission: (assetId, outpoints) => lookup('color-admission', assetId, outpoints),
    spendability: (assetId, outpoints) => lookup('color-spendability', assetId, outpoints),
    async submit(topics, beef, offChain) {
      if (offChain?.length) throw Error('This TTN test supports only ordinary 1Color assets.');
      const signed = [...beef];
      const targets = [...topics];
      if (!targets.length || !signed.length) throw Error('Missing overlay topic or signed BEEF.');
      async function admit() {
        const result: STEAK = await post(
          '/submit',
          {
            'Content-Type': 'application/octet-stream',
            'X-Topics': JSON.stringify(targets),
          },
          new Uint8Array(signed)
        );
        for (const topic of targets) {
          const admitted = result?.[topic]?.outputsToAdmit;
          if (!Array.isArray(admitted) || !admitted.includes(0)) {
            throw Error('The TTN overlay did not admit output 0.');
          }
        }
        return result;
      }
      try {
        return await admit();
      } catch (reason) {
        throw new PendingAdmission(
          [...signed],
          async () => {
            await admit();
          },
          reason
        );
      }
    },
  };
}
