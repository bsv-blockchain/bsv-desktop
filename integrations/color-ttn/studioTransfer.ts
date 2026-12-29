import { COLOR_KEY_ID, ColorPlan, ISSUE, parseColorProtocolID } from '@bsv/color-permission-module';
import {
  Beef,
  Transaction,
  type CreateActionArgs,
  type GetPublicKeyArgs,
  type SignActionResult,
  type WalletInterface,
} from '@bsv/sdk';
import { OneColor } from '@bsv/templates';
import type {
  PermissionsModule,
  PermissionsModuleAction,
  Wallet,
} from '@bsv/wallet-toolbox-client';
import type { ColorModuleStoreLike } from '../../src/lib/permissionModules/color/store';
import { isBlockedNow } from '../../src/lib/components/permissions/blockedApps';
import { checkPlainTransfer } from './settlement';
import {
  lockingScript,
  receiptStore,
  requireEvidence,
  template,
  verifyDestination,
  type Intent,
  type Remittance,
} from './receipt';

type Derivation = Remittance & { child: string; expires: number };
type Funding = {
  intent: Intent;
  proofs: number[];
  approved: boolean;
  generation: number;
  action: PermissionsModuleAction;
  cost: ReturnType<typeof walletCost>;
};

// The permission module reports miner fees. Bind the full debit to the
// current local signer plan, including storage and sats held with tokens.
export function walletCost(wallet: WalletInterface, action: PermissionsModuleAction) {
  const plans = (wallet as unknown as Wallet).pendingSignActions;
  const plan = plans && Object.prototype.hasOwnProperty.call(plans, action.reference)
    ? plans[action.reference] : undefined;
  const tx = action.transaction;
  requireEvidence(
    plan && !action.noSend && plan.reference === action.reference &&
    plan.dcr.reference === action.reference && plan.tx.toHex() === tx.toHex()
  );
  const fees = plan.dcr.outputs.filter((row) => row.providedBy === 'storage' &&
    (row.purpose === 'service-charge' || row.purpose === 'storage-commission'));
  const storage = fees[0]?.satoshis ?? 0;
  const outputs = action.createArgs?.outputs ?? [];
  const inputs = action.createArgs?.inputs ?? [];
  const issued = outputs.reduce((sum, output) => sum + output.satoshis, 0);
  const recovered = inputs.reduce((sum, { outpoint }) => {
    const input = tx.inputs.find((i) =>
      (i.sourceTXID ?? i.sourceTransaction?.id('hex')) + '.' + i.sourceOutputIndex === outpoint);
    const sats = input?.sourceTransaction?.outputs[input.sourceOutputIndex]?.satoshis;
    requireEvidence(sats !== undefined && Number.isSafeInteger(sats) && sats >= 0);
    return sum + sats;
  }, 0);
  const carrier = issued - recovered;
  const debit = plan.amount;
  const network = tx.getFee();
  requireEvidence(
    outputs.length && fees.length <= 1 && fees.every((row) =>
      tx.outputs[row.vout]?.satoshis === row.satoshis &&
      tx.outputs[row.vout]?.lockingScript.toHex() === row.lockingScript) &&
    [network, storage, issued, recovered].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    Number.isSafeInteger(debit) && debit === network + storage + carrier &&
    network + storage <= 500 && debit <= 500
  );
  return { debit, carrier, storage, network };
}

function plainTransfer(args?: CreateActionArgs) {
  const plan = ColorPlan.fromLabels(args?.labels);
  if (
    !plan ||
    plan.assets[0] === ISSUE ||
    plan.profileData ||
    !plan.operations.some((o) => o.operation === 'transfer')
  )
    return;
  const id = plan.assets[0];
  requireEvidence(
    plan.assets.length === 1 &&
      plan.operations.length === 1 &&
      plan.operations[0].assetId === id &&
      !plan.ownedOutputs.length &&
      !plan.sighashTypes.length &&
      !plan.inputPositions.length &&
      !plan.changePositions.length &&
      !args?.options?.noSend &&
      !args?.options?.sendWith?.length &&
      !args?.options?.knownTxids?.length
  );
  return id;
}

// One instance per trusted origin and wallet build. Nothing persists until the user approves the
// actual funded transaction. Every callback is restricted to the pinned app.
export function studioTransfers(
  wallet: WalletInterface,
  sender: string,
  origin: string,
  store: ColorModuleStoreLike,
  local: () => Promise<boolean>
) {
  const journal = receiptStore(wallet, sender, origin, store);
  const keys = new Map<string, Derivation>();
  const signing = new Map<string, Funding>();
  let generation = 0;
  let disposed = false;
  const valid = (gen: number) => !disposed && gen === generation && !isBlockedNow(origin);
  const check = async (gen: number) => {
    requireEvidence(
      (await local()) &&
        (await wallet.getPublicKey({ identityKey: true })).publicKey === sender &&
        valid(gen)
    );
  };

  function observe(args: GetPublicKeyArgs, child: string) {
    if (
      args.keyID !== COLOR_KEY_ID ||
      args.forSelf !== false ||
      !args.counterparty ||
      args.privileged
    )
      return;
    const {
      assetId: id,
      derivationPrefix: prefix,
      derivationSuffix: suffix,
    } = parseColorProtocolID(args.protocolID);
    if (id === ISSUE) return;
    requireEvidence(
      args.counterparty !== sender && [prefix, suffix].every((x) => /^[a-f0-9]{32}$/.test(x))
    );
    if (keys.size >= 32) keys.delete(keys.keys().next().value!);
    keys.set(child, {
      id,
      sender,
      prefix,
      suffix,
      recipient: args.counterparty,
      child,
      expires: Date.now() + 300_000,
    });
  }

  async function funded(
    action: PermissionsModuleAction,
    id: string,
    gen: number
  ): Promise<Funding> {
    const { reference } = action;
    const tx = action.transaction as unknown as Transaction;
    const draft = (wallet as unknown as Wallet).pendingSignActions?.[reference];
    requireEvidence(
      !action.noSend && draft?.dcr.reference === reference && draft.tx.toHex() === tx.toHex()
    );
    const proofs = Array.from(draft.dcr.inputBeef ?? []);
    const proof = Beef.fromBinaryStrict(proofs);
    requireEvidence(!proof.txs.some((t) => t.isTxidOnly) && tx.inputs.length);
    for (const input of tx.inputs) {
      const src = input.sourceTransaction;
      requireEvidence(src && proof.findAtomicTransaction(src.id('hex'))?.toHex() === src.toHex());
    }
    checkPlainTransfer(tx, id);
    const script = tx.outputs[0].lockingScript.toHex();
    const units = OneColor.decode(tx.outputs[0].lockingScript).amount.toString();
    const matches = [...keys.values()].filter(
      (d) => d.id === id && d.expires > Date.now() && lockingScript(id, units, d.child) === script
    );
    requireEvidence(matches.length === 1);
    const { child, expires: _, ...details } = matches[0];
    keys.delete(child);
    const intent = {
      ...details,
      origin,
      reference,
      script,
      units,
      time: Date.now(),
      template: template(tx),
      fee: tx.getFee(),
    };
    await verifyDestination(wallet, intent);
    await check(gen);
    return { intent, proofs, approved: false, generation: gen, action, cost: walletCost(wallet, action) };
  }

  // The module calls this after spendability checks, immediately before
  // signing managed token inputs. The host supplies the identity, never the app.
  async function confirm(
    app: string,
    message: string,
    prompt: (app: string, message: string) => Promise<boolean>
  ) {
    if (app !== origin) return prompt(app, message);
    const msg = JSON.parse(message);
    const gen = generation;
    if (!valid(gen)) return false;
    if (msg.type !== 'color_send' || msg.deploy) return (await prompt(app, message)) && valid(gen);
    const dest = msg.destinations?.[0];
    const found = [...signing.values()].filter((p) => p.intent.script === dest?.lockingScript);
    requireEvidence(found.length === 1);
    const entry = found[0];
    const { intent } = entry;
    const leg = msg.assets?.[0];
    requireEvidence(
      !entry.approved &&
        entry.generation === gen &&
        !msg.handoff &&
        msg.destinations.length === 1 &&
        dest.outputIndex === 0 &&
        dest.role === 'value' &&
        dest.satoshis === 1 &&
        dest.amount === intent.units &&
        dest.assetId === intent.id &&
        msg.satoshis?.fee === intent.fee &&
        msg.assets.length === 1 &&
        leg.assetId === intent.id &&
        leg.outgoingAmount === intent.units &&
        leg.authorityInputs === 0 &&
        leg.foreignAuthorityInputs === 0 &&
        leg.outgoingAuthorities === 0 &&
        leg.keptAuthorities === 0 &&
        leg.minted === '0' &&
        leg.burned === '0' &&
        leg.foreignAmount === '0'
    );
    const { debit, storage, carrier } = entry.cost;
    const detail = { recipient: intent.recipient, units: intent.units, debit, storage, carrier };
    if (!(await prompt(app, JSON.stringify({ ...msg, studioTransfer: detail })))) return false;
    await check(gen);
    const current = walletCost(wallet, entry.action);
    requireEvidence(current.debit === debit && current.network === intent.fee &&
      current.storage === storage && current.carrier === carrier &&
      template(entry.action.transaction as unknown as Transaction) === intent.template);
    // If the write or its readback fails, refuse BEFORE returning true to signBound.
    await journal.approved(intent, entry.proofs);
    await check(gen);
    entry.approved = true;
    return true;
  }

  function decorate(module: PermissionsModule) {
    const handleRequest: NonNullable<PermissionsModule['handleRequest']> = async (req, next) => {
      const gen = generation;
      const result = await module.handleRequest!(req, next);
      if (req.originator === origin && req.method === 'getPublicKey') {
        requireEvidence(valid(gen));
        observe(req.args as GetPublicKeyArgs, (result as { publicKey: string }).publicKey);
      }
      return result;
    };
    const onRequest: PermissionsModule['onRequest'] = async (req) => {
      if (req.originator !== origin) return module.onRequest(req);
      if (req.method === 'createAction') {
        const args = req.args as CreateActionArgs;
        if (plainTransfer(args)) {
          requireEvidence(
            args.outputs?.length === 1 && !args.inputs?.length && args.outputs[0].satoshis === 1
          );
          // Require a standalone BEEF even if a wallet has previously seen an ancestor.
          return module.onRequest({
            ...req,
            args: { ...args, options: { ...args.options, knownTxids: [] } },
          });
        }
      }
      const action = req.action;
      const id = req.method === 'signAction' && action && plainTransfer(action.createArgs);
      if (!id || !action) return module.onRequest(req);
      const entry = await funded(action, id, generation);
      requireEvidence(!signing.has(action.reference));
      signing.set(action.reference, entry);
      try {
        const result = await module.onRequest(req);
        requireEvidence(entry.approved && valid(entry.generation));
        return result;
      } finally {
        signing.delete(action.reference);
      }
    };
    const onResponse: PermissionsModule['onResponse'] = async (res, context) => {
      const { action } = context;
      if (
        context.originator === origin &&
        context.method === 'signAction' &&
        action &&
        plainTransfer(action.createArgs)
      ) {
        // Before the provider can publish, throw or lose the HTTP response.
        const { tx, txid } = res as SignActionResult;
        requireEvidence(tx && txid);
        await journal.signed(action.reference, Array.from(tx), txid);
      }
      return module.onResponse(res, context);
    };
    return { handleRequest, onRequest, onResponse };
  }

  function revoke() {
    generation++;
    keys.clear();
    signing.clear();
  }
  return {
    confirm,
    decorate,
    revoke,
    dispose() {
      disposed = true;
      revoke();
    },
  };
}
