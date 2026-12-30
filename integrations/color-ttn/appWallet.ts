import {
  ColorPlan,
  ISSUE,
  parseAssetBasket,
  type ColorOverlayProvider,
} from '@bsv/color-permission-module';
import {
  Transaction,
  WERR_REVIEW_ACTIONS,
  type AbortActionArgs,
  type CreateActionArgs,
  type InternalizeActionArgs,
  type SignActionArgs,
  type SignActionResult,
} from '@bsv/sdk';
import { RequestInterceptorWallet } from '../../src/lib/RequestInterceptorWallet';
import type { ColorGuardBridge } from '../../src/lib/permissionModules/color/releaseDrain';
import { PendingAdmission } from './provider';
import { checkSigned, settleTtn } from './settlement';

type Host = {
  identityKey: string;
  active: () => boolean;
  provider: ColorOverlayProvider;
  guard: Pick<ColorGuardBridge, 'held' | 'release' | 'released'>;
};

type Send = { selector: string; script: string; origin: string };

function ordinarySend(args: CreateActionArgs, origin?: string): Send | undefined {
  if (!origin || args.options?.noSend || args.options?.sendWith?.length) return;
  const plan = ColorPlan.fromLabels(args.labels);
  if (!plan || plan.profileData || plan.assets.length !== 1 || plan.operations.length !== 1) return;
  const selector = plan.assets[0];
  const operation = plan.operations[0];
  const output = args.outputs?.[0];
  if (
    operation.assetId !== selector ||
    operation.operation !== (selector === ISSUE ? 'deploy-fixed' : 'transfer') ||
    output?.satoshis !== 1 ||
    !output.lockingScript
  )
    return;
  return { selector, script: output.lockingScript.toLowerCase(), origin };
}

/**
 * Development-only HTTP wallet. Every request still goes through the normal
 * permissions manager and its BRC-207 module. Only after a successful wallet
 * response do we check the operator's admissions against the signed result
 * and settle the matching plain-asset hold, exactly as in the native panel.
 */
export class TtnColorAppWallet extends RequestInterceptorWallet {
  private readonly pending = new Map<string, Send>();

  constructor(
    private readonly host: Host,
    ...args: ConstructorParameters<typeof RequestInterceptorWallet>
  ) {
    super(...args);
  }

  override async getVersion(args: object, origin?: string) {
    const result = await super.getVersion(args, origin);
    // Keep the capability supplied by this wallet's own active module within
    // the SDK's 30-byte version limit. Never infer it from a build flag.
    const [base, ...fields] = result.version.split(';').map((s) => s.trim());
    const match = /^wallet-brc100-(\d+\.\d+\.\d+)$/.exec(base);
    if (!match || !fields.includes('brc207-color=4') || !this.host.active()) return result;
    const version = 'wallet-' + match[1] + '; brc207-color=4;';
    return version.length <= 30 ? { ...result, version } : result;
  }

  private async settle(asset: string, tx: Transaction, sender: boolean) {
    const { identityKey, provider, guard, active } = this.host;
    checkSigned(tx);
    const assertCurrent = () => {
      if (!active()) throw Error('The local TTN profile changed during settlement.');
    };
    assertCurrent();
    await settleTtn(
      identityKey,
      provider,
      asset,
      tx,
      {
        held: (key, network) => {
          assertCurrent();
          return guard.held(key, network);
        },
        released: async (key, network, txid) => {
          assertCurrent();
          return guard.released?.(key, network, txid) ?? false;
        },
        release: (key, network, txid) => {
          assertCurrent();
          return guard.release(key, network, txid);
        },
      },
      sender
    );
  }

  private async signed(send: Send, result: SignActionResult, submitted: boolean) {
    if (!result.tx) throw Error('Missing signed TTN transaction. Check Activity before retrying.');
    const tx = Transaction.fromAtomicBEEF(result.tx);
    const txid = tx.id('hex');
    if (
      (result.txid && result.txid !== txid) ||
      tx.outputs[0]?.lockingScript.toHex() !== send.script
    ) {
      throw Error('Unexpected signed TTN transaction. Check Activity before retrying.');
    }
    const asset = send.selector === ISSUE ? txid + '_0' : send.selector;
    if (submitted) {
      try {
        await this.settle(asset, tx, true);
        return;
      } catch {
        // Signing succeeded. Preserve the signed BEEF for review, without a
        // second wallet action or any release on a failed verification.
      }
    }
    throw new WERR_REVIEW_ACTIONS([{ txid, status: 'serviceError' }], [], txid, result.tx);
  }

  private async finish<T extends SignActionResult>(send: Send, request: Promise<T>): Promise<T> {
    let result: T;
    try {
      result = await request;
    } catch (error) {
      if (error instanceof PendingAdmission) await this.signed(send, { tx: error.beef }, false);
      throw error;
    }
    if ('signableTransaction' in result && result.signableTransaction) {
      const { reference } = result.signableTransaction as { reference: string };
      this.pending.set(reference, send);
    } else {
      await this.signed(send, result, true);
    }
    return result;
  }

  override async createAction(args: CreateActionArgs, origin?: string) {
    const send = ordinarySend(args, origin);
    const request = super.createAction(args, origin);
    return send ? this.finish(send, request) : request;
  }

  override async signAction(args: SignActionArgs, origin?: string) {
    const send = this.pending.get(args.reference);
    if (!send || send.origin !== origin) return super.signAction(args, origin);
    this.pending.delete(args.reference);
    const request = super.signAction(args, origin);
    return args.options?.noSend || args.options?.sendWith?.length
      ? request
      : this.finish(send, request);
  }

  override async abortAction(args: AbortActionArgs, origin?: string) {
    const result = await super.abortAction(args, origin);
    if (result.aborted && this.pending.get(args.reference)?.origin === origin)
      this.pending.delete(args.reference);
    return result;
  }

  override async internalizeAction(args: InternalizeActionArgs, origin?: string) {
    const result = await super.internalizeAction(args, origin);
    const [output] = args.outputs;
    if (
      result.accepted &&
      origin &&
      args.outputs.length === 1 &&
      output.outputIndex === 0 &&
      output.protocol === 'basket insertion' &&
      output.insertionRemittance
    ) {
      const target = parseAssetBasket(output.insertionRemittance.basket);
      if (target?.role === 'value') {
        await this.settle(target.assetId, Transaction.fromAtomicBEEF(args.tx), false);
      }
    }
    return result;
  }
}
