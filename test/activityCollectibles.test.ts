import { describe, expect, it, vi } from 'vitest'
import { LockingScript, P2PKH, PrivateKey, PublicKey, Utils, type WalletAction } from '@bsv/sdk'
import { COLLECTIBLE_LABELS, collectibleOfAction, createCollectibleStore, hasCollectibleLabel, hasThumbnail, readLabelledCollectibles } from '../src/lib/pages/Dashboard/activity/activityCollectibles'
import { readActionWithParts } from '../src/lib/pages/Dashboard/activity/actionFee'
import { toCollectible } from '../src/lib/pages/Dashboard/Collectibles/collectiblesModel'
import { MAP_PREFIX, burnScript } from '../src/lib/pages/Dashboard/Collectibles/ordinals'
import { BURN_LABEL, RECEIVE_LABEL, SEND_LABEL } from '../src/lib/pages/Dashboard/Collectibles/collectiblesWallet'

const hex = (text: string) => Utils.toHex(Utils.toArray(text, 'utf8'))
function ordScript(content: string | number[], metadata: Record<string, string> | null, contentType = 'text/plain;charset=utf-8'): string {
  const body = typeof content === 'string' ? Utils.toArray(content, 'utf8') : content
  const owner = PrivateKey.fromRandom().toPublicKey().toString()
  let asm = `OP_0 OP_IF ${hex('ord')} OP_1 ${hex(contentType)} OP_0 ${Utils.toHex(body)} OP_ENDIF ${new P2PKH().lock(PublicKey.fromString(owner).toAddress()).toASM()}`
  if (metadata) { asm += ` OP_RETURN ${hex(MAP_PREFIX)} ${hex('SET')}`; for (const [k, v] of Object.entries(metadata)) asm += ` ${hex(k)} ${hex(v)}` }
  return LockingScript.fromASM(asm).toHex()
}
const plain = () => new P2PKH().lock(PrivateKey.fromRandom().toAddress()).toHex()
const txid = (n: number) => n.toString(16).padStart(64, '0')
const DRAWING = 'ab'.repeat(32)
const card = (door: number, edition: number) => ordScript(`b://${DRAWING}`, { app: 'seasons greetings calendar', type: 'ord', name: `Door ${door} · 1a2b3c4d #${edition}`, door: String(door), edition: String(edition) })

type Output = NonNullable<WalletAction['outputs']>[number]
type Input = NonNullable<WalletAction['inputs']>[number]
const output = (outputIndex: number, satoshis: number, lockingScript: string, extra: Partial<Output> = {}): Output => ({ outputIndex, satoshis, lockingScript, spendable: false, tags: [], outputDescription: '', basket: '', ...extra })
const input = (sourceOutpoint: string, sourceSatoshis: number, sourceLockingScript: string): Input => ({ sourceOutpoint, sourceSatoshis, sourceLockingScript, inputDescription: '', sequenceNumber: 0 })
const action = (n: number, labels: string[], parts: { inputs?: Input[]; outputs?: Output[] } = {}, extra: Partial<WalletAction> = {}): WalletAction =>
  ({ txid: txid(n), satoshis: 0, status: 'completed', isOutgoing: false, description: 'Collectible', version: 1, lockTime: 0, labels, ...parts, ...extra }) as WalletAction

/** Received through the Collectibles page: its 1-sat output kept in the "collectibles" basket. */
const received = (n: number, door = n) => action(n, [RECEIVE_LABEL], { outputs: [output(0, 1, card(door, door), { spendable: true, basket: 'collectibles', tags: ['received'] })] })
/** Sent from here: the collectible spent in, relocked to someone else, change back. */
const sent = (n: number, from: string, door = n) => action(n, [SEND_LABEL], {
  inputs: [input(from, 1, card(door, door)), input(`${txid(900)}.1`, 5000, plain())],
  outputs: [output(0, 1, card(door, door)), output(1, 4990, plain(), { spendable: true, basket: 'default' })],
}, { isOutgoing: true, satoshis: -10 })

/**
 * A stand-in wallet: listActions over `rows` (oldest first, as the wallet lists them), honouring
 * labels (any or all), offset, limit and the script flags, so a read without them finds nothing.
 */
function fakeWallet(rows: WalletAction[]) {
  const listActions = vi.fn(async (args: any) => {
    const wanted: string[] = (args.labels ?? []).filter((label: string) => !label.startsWith('action time '))
    const matching = rows.filter(row => !wanted.length || (args.labelQueryMode === 'all' ? wanted.every(label => row.labels?.includes(label)) : wanted.some(label => row.labels?.includes(label))))
    const offset = args.offset ?? 0
    const page = matching.slice(offset, offset + (args.limit ?? 10)).map(row => ({
      ...row,
      inputs: args.includeInputs ? row.inputs?.map(entry => args.includeInputSourceLockingScripts ? entry : { ...entry, sourceLockingScript: undefined }) : undefined,
      outputs: args.includeOutputs ? row.outputs?.map(entry => args.includeOutputLockingScripts ? entry : { ...entry, lockingScript: undefined }) : undefined,
    }))
    return { totalActions: matching.length, actions: page }
  })
  return { listActions }
}

describe('what a transaction moved', () => {
  it('reads one received or made here from its 1-sat ordinal output, still yours while it is unspent', () => {
    const found = collectibleOfAction(received(1, 7))!
    expect(found).toMatchObject({ source: 'output', owned: true, outpoint: `${txid(1)}.0`, name: 'Door 7 · 1a2b3c4d #7', number: 7, collectionName: 'Seasons greetings calendar', picture: { kind: 'b', txid: DRAWING } })
    // The same collection id the Collectibles page gives it, so "View in Collectibles" opens it.
    expect(found.collectionId).toBe(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: card(7, 7) }, 'collectibles')!.collectionId)
    expect(found.spent).toBeUndefined()
  })

  it('reads one sent or burned from the spent input’s source locking script', () => {
    const from = `${txid(1)}.0`
    const send = collectibleOfAction(sent(2, from, 7))!
    expect(send).toMatchObject({ source: 'input', owned: false, outpoint: from, spent: from, name: 'Door 7 · 1a2b3c4d #7' })
    const burn = collectibleOfAction(action(3, [BURN_LABEL], { inputs: [input(from, 1, card(7, 7))], outputs: [output(0, 0, burnScript())] }))!
    expect(burn).toMatchObject({ source: 'input', owned: false, outpoint: from })
  })

  it('is no longer yours once its output is spent, or kept in a permission module’s basket', () => {
    const later = received(1)
    later.outputs![0] = { ...later.outputs![0], spendable: false }
    expect(collectibleOfAction(later)).toMatchObject({ source: 'output', owned: false })
    const module = action(4, [], { outputs: [output(0, 1, card(1, 1), { spendable: true, basket: 'p token module' })] })
    expect(collectibleOfAction(module)!.owned).toBe(false)
  })

  it('prefers one kept here over the one spent to make it (moved between your own keys)', () => {
    const moved = action(5, [], { inputs: [input(`${txid(1)}.0`, 1, card(3, 3))], outputs: [output(0, 1, card(3, 3), { spendable: true, basket: 'collectibles' })] })
    expect(collectibleOfAction(moved)).toMatchObject({ source: 'output', owned: true, outpoint: `${txid(5)}.0`, spent: `${txid(1)}.0` })
  })

  it('names only what the chain says when a spent input’s basket and metadata are unknown', () => {
    const bare = collectibleOfAction(action(6, [SEND_LABEL], { inputs: [input(`${txid(1)}.0`, 1, ordScript([1, 2, 3], null, 'image/png'))] }))!
    expect(bare).toMatchObject({ name: '', collectionName: '', collectionId: '', picture: { kind: 'inline', contentType: 'image/png', bytes: [1, 2, 3] } })
    expect(hasThumbnail(bare)).toBe(true)
  })

  it('keeps a text inscription as text (never a thumbnail), and sees nothing in plain coins', () => {
    const text = collectibleOfAction(action(7, [], { outputs: [output(0, 1, ordScript('<b>hello</b>', { name: 'Note' }, 'text/html'), { spendable: true, basket: 'collectibles' })] }))!
    expect(text.picture).toEqual({ kind: 'text', contentType: 'text/html', text: '<b>hello</b>' })
    expect(hasThumbnail(text)).toBe(false)
    expect(collectibleOfAction(action(8, [], { inputs: [input(`${txid(9)}.0`, 1000, plain())], outputs: [output(0, 990, plain())] }))).toBeNull()
    // More than 1 sat, or no scripts asked for: not a collectible this can show.
    expect(collectibleOfAction(action(9, [], { outputs: [output(0, 2, card(1, 1), { spendable: true, basket: 'collectibles' })] }))).toBeNull()
    expect(collectibleOfAction(action(10, [], { outputs: [{ ...output(0, 1, ''), lockingScript: undefined }] }))).toBeNull()
  })

  it('knows the Collectibles page’s labels, as the wallet stores them', () => {
    expect(COLLECTIBLE_LABELS).toEqual(['collectible send', 'collectible burn', 'collectible received'])
    expect(hasCollectibleLabel({ labels: ['outbound', 'collectible send'] })).toBe(true)
    expect(hasCollectibleLabel({ labels: ['collectible'] })).toBe(false)
    expect(hasCollectibleLabel({})).toBe(false)
  })
})

describe('one batch read for the labelled actions on screen', () => {
  it('asks once for every collectible label, with inputs, outputs and their scripts', async () => {
    const wallet = fakeWallet([received(1), sent(2, `${txid(1)}.0`), action(3, ['outbound'])])
    const read = await readLabelledCollectibles(wallet, 'admin', [txid(1), txid(2)])
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
    const [args, originator] = wallet.listActions.mock.calls[0] as any
    expect(originator).toBe('admin')
    expect(args).toMatchObject({ labels: [SEND_LABEL, BURN_LABEL, RECEIVE_LABEL], labelQueryMode: 'any', includeInputs: true, includeInputSourceLockingScripts: true, includeOutputs: true, includeOutputLockingScripts: true, offset: 0 })
    expect(read.total).toBe(2)
    expect(read.found.get(txid(1))?.source).toBe('output')
    expect(read.found.get(txid(2))?.source).toBe('input')
  })

  it('goes to the newest page when there are more than one page holds', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => received(i + 1))
    const wallet = fakeWallet(rows)
    const read = await readLabelledCollectibles(wallet, 'admin', [txid(40), txid(39)], { span: 2 })
    expect(read.found.get(txid(40))).toBeTruthy()
    expect(read.calls).toBe(2)
    expect((wallet.listActions.mock.calls[1] as any)[0].offset).toBe(30)
  })

  it('starts at the newest page straight away once the count is known, reaching a little past it', async () => {
    const wallet = fakeWallet(Array.from({ length: 42 }, (_, i) => received(i + 1)))
    const read = await readLabelledCollectibles(wallet, 'admin', [txid(42), txid(41)], { span: 2, knownTotal: 40 })
    expect(read.calls).toBe(1)
    expect(read.found.get(txid(42))).toBeTruthy()
  })

  it('reads further back for an older one a filtered list asked about, newest first', async () => {
    const wallet = fakeWallet(Array.from({ length: 40 }, (_, i) => received(i + 1)))
    const read = await readLabelledCollectibles(wallet, 'admin', [txid(6)], { span: 1, knownTotal: 40 })
    expect(read.found.get(txid(6))).toBeTruthy()
    expect(wallet.listActions.mock.calls.map(call => (call as any)[0].offset)).toEqual([35, 25, 15, 5])
  })
})

describe('the session store', () => {
  const scope = 'me:main'

  it('reads only labelled actions, in one call, and never the same transaction twice', async () => {
    const store = createCollectibleStore()
    const wallet = fakeWallet([received(1), action(2, ['outbound']), sent(3, `${txid(1)}.0`, 1)])
    const onScreen = [received(1), action(2, ['outbound']), sent(3, `${txid(1)}.0`, 1)].reverse()
    await store.resolve(wallet, 'admin', scope, onScreen)
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
    expect(store.get(scope, txid(3))?.source).toBe('input')
    // Unlabelled: not read here (the details sheet can tell), so not known yet.
    expect(store.get(scope, txid(2))).toBeUndefined()
    // Home after Activity, a re-render, a refresh: all known, no call.
    await store.resolve(wallet, 'admin', scope, onScreen.slice(0, 2))
    await store.resolve(wallet, 'admin', scope, onScreen)
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
  })

  it('remembers a labelled action that moved no collectible, so it isn’t asked again', async () => {
    const store = createCollectibleStore()
    const odd = action(4, [RECEIVE_LABEL], { outputs: [output(0, 100, plain(), { spendable: true, basket: 'default' })] })
    const wallet = fakeWallet([odd])
    await store.resolve(wallet, 'admin', scope, [odd])
    await store.resolve(wallet, 'admin', scope, [odd])
    expect(store.get(scope, txid(4))).toBeNull()
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
  })

  it('makes one read when two lists ask at once, and keeps wallets and networks apart', async () => {
    const store = createCollectibleStore()
    const wallet = fakeWallet([received(1)])
    await Promise.all([store.resolve(wallet, 'admin', scope, [received(1)]), store.resolve(wallet, 'admin', scope, [received(1)])])
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
    expect(store.get('me:test', txid(1))).toBeUndefined()
    await store.resolve(wallet, 'admin', 'me:test', [received(1)])
    expect(wallet.listActions).toHaveBeenCalledTimes(2)
  })

  it('asks again next time when the wallet didn’t answer', async () => {
    const store = createCollectibleStore()
    const listActions = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce({ totalActions: 1, actions: [received(1)] })
    await store.resolve({ listActions }, 'admin', scope, [received(1)])
    expect(store.get(scope, txid(1))).toBeUndefined()
    await store.resolve({ listActions }, 'admin', scope, [received(1)])
    expect(store.get(scope, txid(1))?.owned).toBe(true)
  })

  it('tells its listeners when it learns something', async () => {
    const store = createCollectibleStore()
    const listener = vi.fn()
    const stop = store.subscribe(listener)
    const before = store.version()
    await store.resolve(fakeWallet([received(1)]), 'admin', scope, [received(1)])
    expect(listener).toHaveBeenCalled()
    expect(store.version()).toBeGreaterThan(before)
    stop()
  })

  it('stops offering to open one that a later transaction spent', async () => {
    const store = createCollectibleStore()
    await store.resolve(fakeWallet([received(1)]), 'admin', scope, [received(1)])
    expect(store.get(scope, txid(1))?.owned).toBe(true)
    await store.resolve(fakeWallet([received(1), sent(2, `${txid(1)}.0`, 1)]), 'admin', scope, [sent(2, `${txid(1)}.0`, 1)])
    expect(store.get(scope, txid(1))?.owned).toBe(false)
  })
})

describe('an unlabelled one, from the details sheet’s own read', () => {
  it('recognises a collectible an app made, from the one transaction read with its scripts', async () => {
    const minted = action(7, ['outbound', 'action time 5000'], { inputs: [input(`${txid(900)}.0`, 1000, plain())], outputs: [output(0, 1, ordScript([9, 9], { name: 'Ticket' }, 'image/webp'), { spendable: true, basket: 'ordinals' }), output(1, 980, plain(), { spendable: true, basket: 'default' })] }, { isOutgoing: true, satoshis: -20 })
    const wallet = fakeWallet([minted])
    const row = await readActionWithParts(wallet, 'admin', { txid: minted.txid, labels: minted.labels }, 5000, true)
    expect(wallet.listActions).toHaveBeenCalledTimes(1)
    expect((wallet.listActions.mock.calls[0] as any)[0]).toMatchObject({ includeInputs: true, includeOutputs: true, includeInputSourceLockingScripts: true, includeOutputLockingScripts: true })
    const found = collectibleOfAction(row!)
    expect(found).toMatchObject({ name: 'Ticket', collectionName: 'Ordinals', owned: true, picture: { kind: 'inline', contentType: 'image/webp' } })
    // Handed to the store, it shows on the row too, with no batch read.
    const store = createCollectibleStore()
    store.set('me:main', minted.txid, found)
    expect(store.get('me:main', minted.txid)?.name).toBe('Ticket')
  })

  it('asks for no scripts when only the fee is wanted', async () => {
    const wallet = fakeWallet([action(8, ['outbound'], { outputs: [output(0, 1, card(1, 1), { spendable: true, basket: 'collectibles' })] })])
    const row = await readActionWithParts(wallet, 'admin', { txid: txid(8), labels: [] }, 1000)
    expect(collectibleOfAction(row!)).toBeNull()
  })
})
