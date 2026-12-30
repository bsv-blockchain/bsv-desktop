import { assertUnlocks } from '@bsv/color-permission-module';
import { OneColor } from '@bsv/templates';
import { Transaction, type LookupAnswer } from '@bsv/sdk';
import type { ColorOverlayProvider } from '@bsv/color-permission-module';
import type { ColorGuardBridge } from '../../src/lib/permissionModules/color/releaseDrain';

// Scope settlement to this trial's canonical single-asset outputs. Reject
// attributes (including Mandala), authority supply and arbitrary scripts.
export function checkPlainTransfer(tx: Transaction, asset: string): number[] {
  const id = tx.id('hex');
  const indices: number[] = [];
  for (const [vout, output] of tx.outputs.entries()) {
    const hex = output.lockingScript.toHex();
    if (/^76a914[0-9a-f]{40}88ac$/.test(hex)) continue;
    const token = OneColor.decode(output.lockingScript);
    const deploy = token.role === 'deploy';
    if (
      token.payload !== undefined ||
      !token.restPubKeyHash ||
      token.amount < 1n ||
      output.satoshis !== 1 ||
      token.role === 'authority' ||
      (deploy
        ? vout !== 0 || id + '_0' !== asset
        : !token.tokenId || OneColor.tokenIdToString(token.tokenId) !== asset)
    ) {
      throw Error('Only ordinary fixed-supply 1Color outputs can settle here.');
    }
    indices.push(vout);
  }
  if (indices[0] !== 0) throw Error('Expected a 1Color output at index zero.');
  return indices;
}

function matchAdmission(answer: LookupAnswer, tx: Transaction, expected: number[]) {
  const missing = new Set(expected);
  if (answer.type !== 'output-list') throw Error('Expected a 1Color admission result.');
  for (const output of answer.outputs) {
    const actual = Transaction.fromBEEF(output.beef, output.txid);
    if (actual.id('hex') !== tx.id('hex') || !missing.delete(output.outputIndex)) {
      throw Error('Unexpected 1Color admission result.');
    }
  }
  if (missing.size) throw Error('The overlay has not admitted every 1Color output.');
}

export function checkSigned(tx: Transaction) {
  if (!tx.inputs.length) throw Error('Expected signed transaction inputs.');
  for (let i = 0; i < tx.inputs.length; i++) {
    assertUnlocks(tx as unknown as Parameters<typeof assertUnlocks>[0], i);
  }
}

export async function verifyTtnAdmission(provider: ColorOverlayProvider, asset: string, tx: Transaction) {
  const deployId = asset.slice(0, 64);
  const deployment = await provider.admission(asset, [deployId + '.0']);
  if (
    deployment.type !== 'output-list' ||
    deployment.outputs.length !== 1 ||
    deployment.outputs[0].outputIndex !== 0
  )
    throw Error('Missing 1Color deployment.');
  const deploy = Transaction.fromBEEF(deployment.outputs[0].beef, deployId);
  if (
    deploy.id('hex') !== deployId ||
    checkPlainTransfer(deploy, asset).length !== 1 ||
    OneColor.decode(deploy.outputs[0].lockingScript).role !== 'deploy'
  ) {
    throw Error('Unexpected 1Color deployment.');
  }

  async function verify(current: Transaction) {
    const indices = checkPlainTransfer(current, asset);
    const points = indices.map((i) => current.id('hex') + '.' + i);
    matchAdmission(await provider.admission(asset, points), current, indices);
    return indices;
  }

  await verify(tx);
  return verify;
}

/**
 * The main process holds all 1Color broadcasts. Release only the identified
 * transfer after matching its complete admission against the fixed local
 * provider and checking its original unprofiled deploy. Never release
 * unrelated holds, including transactions from other profiles or chains.
 */
export async function settleTtn(
  walletKey: string,
  provider: ColorOverlayProvider,
  asset: string,
  tx: Transaction,
  guard: Pick<ColorGuardBridge, 'held' | 'release' | 'released'> = window.electronAPI.colorGuard,
  waitForSender = false
) {
  const txid = tx.id('hex');
  const verify = await verifyTtnAdmission(provider, asset, tx);
  // Delayed actions first reach the guard in the monitor's send tick (normally
  // 7–15 seconds). Do not mark a send successful before the journal exists.
  let held = new Set(await guard.held(walletKey, 'ttn'));
  // Owned fixed supplies must be released before the operator can attest
  // spendability. A later credit retry or the app's outer settlement can
  // encounter the completed release. Never infer it from an empty held list.
  if (
    waitForSender && !held.has(txid) && asset === txid + '_0' &&
    (await guard.released?.(walletKey, 'ttn', txid)) === true
  ) return;
  for (let i = 0; waitForSender && !held.has(txid) && i < 35; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    held = new Set(await guard.held(walletKey, 'ttn'));
  }
  if (waitForSender && !held.has(txid)) {
    throw Error(
      'The overlay admitted this transfer. The wallet has not queued it for release yet.'
    );
  }
  // A single action may spend both a token and ordinary fee change from
  // the same held transaction. Require a token input from each parent,
  // independent of input order, before releasing any part of the chain.
  const parents = new Map<string, { source: Transaction; spent: Set<number> }>();
  for (const input of tx.inputs) {
    const source = input.sourceTransaction;
    const id = input.sourceTXID ?? source?.id('hex');
    if (!id || !held.has(id)) continue;
    const index = input.sourceOutputIndex;
    const spent = parents.get(id)?.spent ?? new Set<number>();
    if (!source || source.id('hex') !== id || !source.outputs[index] || spent.has(index)) {
      throw Error('The held input requires separate settlement.');
    }
    spent.add(index);
    parents.set(id, { source, spent });
  }
  for (const { source, spent } of parents.values()) {
    const tokens = await verify(source);
    if (!tokens.some((index) => spent.has(index))) {
      throw Error('The held input requires separate settlement.');
    }
  }
  for (const id of parents.keys()) await guard.release(walletKey, 'ttn', id);
  if (held.has(txid)) await guard.release(walletKey, 'ttn', txid);
}
