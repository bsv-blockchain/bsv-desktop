import {
  ColorPlan,
  ISSUE,
  assetBasket,
  readColorCustody,
  colorProtocolID,
  COLOR_KEY_ID,
  type ColorPermissionModule,
  type ColorOverlayProvider,
} from '@bsv/color-permission-module';
import {
  Beef,
  Hash,
  MerklePath,
  Transaction,
  Utils,
  type WalletInterface,
  type CreateActionArgs,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import type { PermissionsModule } from '@bsv/wallet-toolbox-client';
import type { ColorGuardBridge } from '../../src/lib/permissionModules/color/releaseDrain';
import { walletCost } from './studioTransfer';
import { studioHost } from './bridge';
import { checkedIdentity, type InventoryHolding, type Transfer } from './actions';
import { checkPlainTransfer, checkSigned, settleTtn } from './settlement';

const idPattern = /^[0-9a-f]{64}$/;
const maxBytes = 2 * 1024 * 1024;
const origin = 'color.local';
const missing =
  'The wallet could not verify the original issuance. Check Activity before continuing.';
const unfinished = 'Issuance signed. Open 1Color in this wallet to finish without paying again.';

function requireMatch(value: unknown): asserts value {
  if (!value) throw Error(missing);
}

async function row(identity: string, method: string, txid: string) {
  requireMatch(idPattern.test(txid));
  const response = await window.electronAPI.storage.callMethod(identity, 'ttn', method, [
    { partial: method === 'findOutputs' ? { txid, vout: 0 } : { txid }, paged: { limit: 2 } },
  ]);
  const rows = response.result;
  requireMatch(response.success && Array.isArray(rows) && rows.length <= 1);
  if (!rows.length) return;
  requireMatch(rows[0]?.txid === txid);
  return rows[0];
}

function fixedSupply(tx: Transaction) {
  const asset = tx.id('hex') + '_0';
  requireMatch(checkPlainTransfer(tx, asset).length === 1);
  const token = OneColor.decode(tx.outputs[0].lockingScript);
  requireMatch(token.role === 'deploy');
  for (const input of tx.inputs) {
    const source = input.sourceTransaction?.outputs[input.sourceOutputIndex];
    requireMatch(source && /^76a914[0-9a-f]{40}88ac$/.test(source.lockingScript.toHex()));
  }
  checkSigned(tx);
  return token.amount;
}

// This host has local storage only. The wallet can omit known inputs, or
// include a mined subject whose proof cuts off all inputs. The operator
// needs the signed subject and its funding chain to check the deployment.
export async function issuanceProof(identity: string, id: string): Promise<Transaction> {
  const action = await row(identity, 'findTransactions', id);
  requireMatch(
    (action?.isOutgoing === true || action?.isOutgoing === 1) &&
      ['unproven', 'completed', 'unprocessed', 'sending', 'nosend'].includes(action.status),
  );

  const sources = new Map<string, Transaction>();
  let budget = maxBytes;
  async function load(txid: string, depth: number): Promise<Transaction> {
    const known = sources.get(txid);
    if (known) return known;
    requireMatch(depth <= 24 && sources.size < 64);
    const proven = await row(identity, 'findProvenTxs', txid);
    const data = proven ?? (await row(identity, 'findProvenTxReqs', txid));
    requireMatch(data?.rawTx?.length && !['invalid', 'doubleSpend'].includes(data.status));
    budget -= data.rawTx.length;
    requireMatch(budget >= 0);
    const tx = Transaction.fromBinary(Array.from<number>(data.rawTx));
    requireMatch(tx.id('hex') === txid);
    if (depth && proven) {
      requireMatch(proven.merklePath?.length);
      budget -= proven.merklePath.length;
      requireMatch(budget >= 0);
      const path = MerklePath.fromBinary(Array.from<number>(proven.merklePath));
      requireMatch(
        path.blockHeight === proven.height && path.computeRoot(txid) === proven.merkleRoot,
      );
      tx.merklePath = path;
    } else {
      requireMatch(tx.inputs.length);
      for (const input of tx.inputs) {
        requireMatch(input.sourceTXID);
        input.sourceTransaction = await load(input.sourceTXID, depth + 1);
        requireMatch(input.sourceTransaction.outputs[input.sourceOutputIndex]);
      }
    }
    sources.set(txid, tx);
    return tx;
  }
  const tx = await load(id, 0);
  fixedSupply(tx);
  const bytes = tx.toAtomicBEEF();
  requireMatch(bytes.length <= maxBytes && Beef.fromBinaryStrict(bytes).isValid(false));
  return tx;
}

// The host checks only the self-deployment being signed or resumed. CPM
// has already persisted its journal and checked admission at this boundary.
// Never substitute an admission response for an actual unspent response.
type ActiveIssuance = { id: string; release: () => Promise<void>; check: () => Promise<void> };
const issuingNow = new WeakMap<ColorOverlayProvider, ActiveIssuance>();
export function issuanceProvider(
  identity: string,
  provider: ColorOverlayProvider,
  local: () => Promise<boolean>,
): ColorOverlayProvider {
  const scoped: ColorOverlayProvider = {
    ...provider,
    async spendability(asset, points) {
      const current = issuingNow.get(scoped);
      if (!current || asset !== current.id + '_0' || points.length !== 1 || points[0] !== current.id + '.0') {
        return provider.spendability(asset, points);
      }
      await current.release();
      const evidence = await provider.spendability(asset, points);
      await current.check();
      return evidence;
    },
    async submit(topics, beef, offChain) {
      if (topics.length !== 1 || topics[0] !== 'tm_color' || offChain?.length) {
        return provider.submit(topics, beef, offChain);
      }
      requireMatch((await local()) && beef.length && beef.length <= maxBytes);
      const packet = Beef.fromBinaryStrict(beef);
      const tx = Transaction.fromAtomicBEEF(beef);
      requireMatch(tx.id('hex') === packet.atomicTxid);
      if (!tx.merklePath && packet.isValid(false)) {
        fixedSupply(tx);
        return provider.submit(topics, beef);
      }
      const original = await issuanceProof(identity, tx.id('hex'));
      requireMatch((await local()) && tx.toHex() === original.toHex());
      return provider.submit(topics, original.toAtomicBEEF());
    },
  };
  return scoped;
}

type Recovery = {
  pending: (list?: InventoryHolding[]) => Promise<string[]>;
  finish: (id: string) => Promise<Transfer>;
};
const hosts = new WeakMap<WalletInterface, Recovery>();
export function issuanceRecovery(wallet: WalletInterface) {
  return hosts.get(wallet);
}

// A crash after CPM filed the credit can leave just the broadcast guard.
// Require the exact spendable deployment and this profile's own custody
// before considering any such held transaction for release.
async function verifyCredit(
  wallet: WalletInterface,
  identity: string,
  tx: Transaction,
  units: bigint,
) {
  const txid = tx.id('hex');
  const { outputs, totalOutputs } = await wallet.listOutputs(
    {
      basket: assetBasket(txid + '_0', 'value'),
      include: 'locking scripts',
      includeCustomInstructions: true,
      limit: 2,
    },
    origin,
  );
  const [credit] = outputs;
  const script = tx.outputs[0].lockingScript.toHex();
  requireMatch(
    totalOutputs === 1 &&
      outputs.length === 1 &&
      credit.spendable &&
      credit.outpoint === txid + '.0' &&
      credit.lockingScript === script &&
      credit.satoshis === 1 &&
      credit.customInstructions,
  );
  await verifyCustody(wallet, identity, units, script, credit.customInstructions);
}

async function verifyCustody(
  wallet: WalletInterface,
  identity: string,
  units: bigint,
  script: string,
  instructions: string,
) {
  const custody = await readColorCustody(wallet, instructions, origin);
  requireMatch(custody.senderIdentityKey === identity && custody.assetId === ISSUE);
  const { publicKey } = await wallet.getPublicKey(
    {
      protocolID: colorProtocolID(ISSUE, custody.derivationPrefix, custody.derivationSuffix),
      keyID: COLOR_KEY_ID,
      counterparty: identity,
      forSelf: true,
    },
    origin,
  );
  requireMatch(
    new OneColor().lock(null, units, Hash.hash160(Utils.toArray(publicKey, 'hex'))).toHex() ===
      script,
  );
}

// Host-only. The external wallet interface has no method for listing or
// resuming another app's deployment. The capability dies on a profile switch.
export function bindIssuances(
  wallet: WalletInterface,
  identity: string,
  module: Pick<ColorPermissionModule, 'pendingDeployments' | 'retryDeployment'>,
  provider: ColorOverlayProvider,
  local: () => Promise<boolean>,
  guard?: Pick<ColorGuardBridge, 'held' | 'release' | 'released'>,
) {
  let busy = false;
  let signing:
    | { app: string; units: string; cost: ReturnType<typeof walletCost>; approved: boolean }
    | undefined;
  async function check() {
    requireMatch(
      (await local()) &&
        (await checkedIdentity(wallet)) === identity &&
        hosts.get(wallet) === recovery,
    );
  }
  async function release(tx: Transaction) {
    const id = tx.id('hex');
    requireMatch(guard);
    await check();
    await settleTtn(identity, provider, id + '_0', tx, {
      async held(key, chain) {
        await check();
        return guard.held(key, chain);
      },
      async released(key, chain, txid) {
        await check();
        return guard.released?.(key, chain, txid) ?? false;
      },
      async release(key, chain, txid) {
        requireMatch(txid === id);
        await check();
        await guard.release(key, chain, txid);
      },
    }, true);
    requireMatch(!(await guard.held(identity, 'ttn')).includes(id));
    await check();
  }

  async function withIssuance<T>(id: string, run: () => Promise<T>): Promise<T> {
    requireMatch(!issuingNow.has(provider) && idPattern.test(id));
    const current = {
      id,
      check,
      async release() {
        await check();
        requireMatch((await module.pendingDeployments()).includes(id));
        const tx = await issuanceProof(identity, id);
        const output = await row(identity, 'findOutputs', id);
        const script = tx.outputs[0].lockingScript.toHex();
        // This output belongs to the original local action. CPM has not yet
        // put it in the asset basket. Verify its stored derivation and key.
        requireMatch(
          output?.vout === 0 && output.satoshis === 1 && output.spendable === true &&
          output.spentBy == null && output.basketId == null && output.customInstructions &&
          output.lockingScript?.length && Utils.toHex(Array.from<number>(output.lockingScript)) === script,
        );
        await verifyCustody(wallet, identity, fixedSupply(tx), script, output.customInstructions);
        await release(tx);
      },
    };
    issuingNow.set(provider, current);
    try {
      return await run();
    } finally {
      issuingNow.delete(provider);
    }
  }

  const recovery: Recovery = {
    async pending(list = []) {
      await check();
      const ids = new Set(await module.pendingDeployments());
      if (guard && list.length) {
        const held = new Set(await guard.held(identity, 'ttn'));
        for (const { id, points } of list) {
          const txid = id.slice(0, 64);
          if (held.has(txid) && id === txid + '_0' && points.includes(txid + '.0')) ids.add(txid);
        }
      }
      return Array.from(ids);
    },
    async finish(id) {
      requireMatch(!busy && !signing && !issuingNow.has(provider) && guard && idPattern.test(id));
      busy = true;
      try {
        await check();
        const pending = (await module.pendingDeployments()).includes(id);
        requireMatch(pending || (await guard.held(identity, 'ttn')).includes(id));
        const tx = await issuanceProof(identity, id);
        const units = fixedSupply(tx);
        await check();
        if (pending) await withIssuance(id, () => module.retryDeployment(id));
        await check();
        await verifyCredit(wallet, identity, tx, units);
        // A legacy journal may already have filed the credit while the
        // broadcast remained held. Verify that exact credit before release.
        if ((await guard.held(identity, 'ttn')).includes(id)) await release(tx);
        await check();
        return { txid: id, id: id + '_0', units };
      } finally {
        busy = false;
      }
    },
  };
  hosts.set(wallet, recovery);
  function issuing(args?: CreateActionArgs) {
    if (!args?.labels?.length) return false;
    const plan = ColorPlan.fromLabels(args.labels);
    return plan?.operations.some((op) => op.operation === 'deploy-fixed');
  }
  return {
    async confirm(
      app: string,
      message: string,
      prompt: (app: string, message: string) => Promise<boolean>,
    ) {
      const msg = JSON.parse(message);
      if (msg.type !== 'color_send' || !msg.deploy || (app !== origin && app !== studioHost)) {
        return prompt(app, message);
      }
      const entry = signing;
      requireMatch(
        entry &&
          entry.app === app &&
          !entry.approved &&
          !msg.handoff &&
          msg.deploy.operation === 'deploy-fixed' &&
          msg.deploy.owned &&
          msg.deploy.amount === entry.units &&
          !msg.destinations.length &&
          !msg.assets.length &&
          msg.satoshis.fee === entry.cost.network,
      );
      const { storage, debit } = entry.cost;
      if (!(await prompt(app, JSON.stringify({ ...msg, issuanceCost: { storage, debit } }))))
        return false;
      await check();
      entry.approved = true;
      return true;
    },
    dispose() {
      if (hosts.get(wallet) === recovery) hosts.delete(wallet);
    },
    decorate(hooks: PermissionsModule): PermissionsModule {
      return {
        handleRequest: hooks.handleRequest!.bind(hooks),
        async onRequest(req) {
          if (
            (req.method === 'createAction' && issuing(req.args as CreateActionArgs)) ||
            (req.method === 'signAction' && issuing(req.action?.createArgs))
          ) {
            if (busy || issuingNow.has(provider) || (await recovery.pending()).length) throw Error(unfinished);
            const app = req.originator;
            if (
              req.method === 'signAction' &&
              req.action &&
              (app === origin || app === studioHost)
            ) {
              const action = req.action;
              const tx = action.transaction;
              const script = tx.outputs[0].lockingScript;
              const token = OneColor.decode(
                script as unknown as Parameters<typeof OneColor.decode>[0],
              );
              const cost = walletCost(wallet, action);
              const original = tx.toHex();
              requireMatch(
                !signing &&
                  token.role === 'deploy' &&
                  !token.payload &&
                  cost.carrier === 1 &&
                  !action.createArgs?.inputs?.length &&
                  action.createArgs?.outputs?.length === 1 &&
                  action.createArgs.outputs[0].lockingScript === script.toHex(),
              );
              signing = { app, cost, units: token.amount.toString(), approved: false };
              try {
                const result = await hooks.onRequest(req);
                const current = walletCost(wallet, action);
                requireMatch(
                  signing.approved &&
                    tx.toHex() === original &&
                    current.debit === cost.debit &&
                    current.network === cost.network &&
                    current.storage === cost.storage,
                );
                return result;
              } finally {
                signing = undefined;
              }
            }
          }
          return hooks.onRequest(req);
        },
        async onResponse(result, ctx) {
          try {
            if (ctx.method === 'signAction' && ctx.action && !ctx.action.noSend &&
                (ctx.originator === origin || ctx.originator === studioHost) &&
                issuing(ctx.action.createArgs)) {
              const signed = result as { tx?: number[] };
              if (signed?.tx) {
                const id = Transaction.fromAtomicBEEF(signed.tx).id('hex');
                return await withIssuance(id, () => hooks.onResponse(result, ctx));
              }
            }
            return await hooks.onResponse(result, ctx);
          } catch (error) {
            if (
              ctx.method === 'signAction' &&
              issuing(ctx.action?.createArgs) &&
              (await module.pendingDeployments()).length &&
              !(error instanceof Error && error.message.includes('session'))
            ) {
              throw Error(unfinished);
            }
            throw error;
          }
        },
      };
    },
  };
}
