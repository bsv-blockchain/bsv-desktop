import { afterEach, describe, expect, it, vi } from 'vitest'
import { LockingScript, P2PKH, PrivateKey, ProtoWallet, PublicKey, Spend, Transaction, UnlockingScript, Utils, type WalletInterface } from '@bsv/sdk'
import { marketToken, parseTwetch } from '../src/lib/pages/Dashboard/Collectibles/twetch'
import { locateTwetch } from '../src/lib/pages/Dashboard/Collectibles/twetchLookup'
import { wocFetch } from '../src/lib/utils/RateLimitedFetch'

import {
  basketsToScan, browse, burnConfirmed, collectionOf, displayName, sentenceCase, collectionSlug, estimateMoveFee, groupCollections, itemNumber, matchesCollection, matchesItem,
  parseDelivery, pictureOf, sortCollections, sortItems, toCollectible, type Collectible,
} from '../src/lib/pages/Dashboard/Collectibles/collectiblesModel'
import { MAP_PREFIX, parseOrdinal, parseUnlockParams } from '../src/lib/pages/Dashboard/Collectibles/ordinals'
import { importTwetch, twetchAddress, MAX_INTAKE_ATTEMPTS, MIN_INTAKE_SPAN_MS, burnCollectible, loadCollectibles, readOutbox, receiveCollectibles, retryOutbox, sendToAddress, sendToIdentity, writeOutbox, type IntakeAttempts } from '../src/lib/pages/Dashboard/Collectibles/collectiblesWallet'

const hex = (text: string) => Utils.toHex(Utils.toArray(text, 'utf8'))
function ordScript(owner: string, content: string | number[], metadata: Record<string, string> | null, contentType = 'text/plain;charset=utf-8'): string {
  const body = typeof content === 'string' ? Utils.toArray(content, 'utf8') : content
  let asm = `OP_0 OP_IF ${hex('ord')} OP_1 ${hex(contentType)} OP_0 ${Utils.toHex(body)} OP_ENDIF ${new P2PKH().lock(PublicKey.fromString(owner).toAddress()).toASM()}`
  if (metadata) { asm += ` OP_RETURN ${hex(MAP_PREFIX)} ${hex('SET')}`; for (const [k, v] of Object.entries(metadata)) asm += ` ${hex(k)} ${hex(v)}` }
  return LockingScript.fromASM(asm).toHex()
}
const someKey = () => PrivateKey.fromRandom().toPublicKey().toString()
const txid = (n: number) => n.toString(16).padStart(64, '0')
const card = (door: number, edition: number, extra: Record<string, string> = {}) => ordScript(someKey(), `b://${'ab'.repeat(32)}`, { app: 'seasons greetings calendar', type: 'ord', name: `Door ${door} · 1a2b3c4d #${edition}`, door: String(door), edition: String(edition), artwork: '1a2b3c4d', ...extra })
const instructions = JSON.stringify({ protocolID: [2, 'advent calendar card'], keyID: 'k 1', counterparty: someKey() })

describe('collectibles from wallet outputs', () => {
  it('keeps spendable 1-sat ordinals with their name, number, collection, traits and how to sign them', () => {
    const item = toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: card(7, 3), customInstructions: instructions, tags: ['door 7'] }, 'advent calendar cards')!
    expect(item.name).toBe('Door 7 · 1a2b3c4d #3')
    expect(item.number).toBe(3)
    expect(item.collectionName).toBe('Seasons greetings calendar')
    expect(item.picture).toEqual({ kind: 'b', txid: 'ab'.repeat(32) })
    expect(item.traits).toEqual([['door', '7'], ['edition', '3'], ['artwork', '1a2b3c4d']])
    expect(item.unlock?.keyID).toBe('k 1')
    expect(item.tags).toEqual(['door 7'])
  })

  it('skips what is not a collectible: plain coins, more than 1 sat, spent, or no script', () => {
    const plain = new P2PKH().lock(PrivateKey.fromRandom().toAddress()).toHex()
    expect(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: plain }, 'default')).toBeNull()
    expect(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 2, lockingScript: card(1, 1) }, 'b')).toBeNull()
    expect(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: card(1, 1), spendable: false }, 'b')).toBeNull()
    expect(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1 }, 'b')).toBeNull()
  })

  it('marks one the wallet has no signing instructions for as not movable', () => {
    expect(toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: card(1, 1) }, 'b')!.unlock).toBeNull()
  })

  it('names a collectible without metadata after its basket', () => {
    const item = toCollectible({ outpoint: `${txid(9)}.2`, satoshis: 1, lockingScript: ordScript(someKey(), [1, 2], null, 'image/png') }, 'my things')!
    expect(item.collectionName).toBe('My things')
    expect(item.name).toBe(`My things ${txid(9).slice(0, 8)}`)
    expect(item.picture).toEqual({ kind: 'inline', contentType: 'image/png', bytes: [1, 2] })
  })

  it('groups by 1Sat collection id, then MAP collection, then app, then basket', () => {
    expect(collectionOf({ subTypeData: '{"collectionId":"abc_0"}', collection: 'Pets' }, 'b')).toEqual({ key: 'collection:abc_0', name: 'Pets' })
    expect(collectionOf({ collection: 'Pets', app: 'x' }, 'b').name).toBe('Pets')
    expect(collectionOf({ app: 'x' }, 'b')).toEqual({ key: 'app:x', name: 'x' })
    expect(collectionOf({}, 'b')).toEqual({ key: 'basket:b', name: 'b' })
    expect(collectionSlug('app:x')).not.toBe(collectionSlug('app:X '))
    expect(collectionSlug('app:Seasons Greetings')).toMatch(/^app-seasons-greetings-[0-9a-z]+$/)
  })

  it('numbers items by edition, number, mintNumber or #N in the name', () => {
    expect(itemNumber({ edition: '12' }, '')).toBe(12)
    expect(itemNumber({ subTypeData: '{"mintNumber":4}' }, '')).toBe(4)
    expect(itemNumber({}, 'Rare cat #77')).toBe(77)
    expect(itemNumber({}, 'No number')).toBeUndefined()
  })

  it('shows text inscriptions as a snippet and others as a typed placeholder', () => {
    expect(pictureOf('text/plain', Utils.toArray('hello', 'utf8'))).toEqual({ kind: 'text', contentType: 'text/plain', text: 'hello' })
    expect(pictureOf('application/json', Utils.toArray('{"a":1}', 'utf8')).kind).toBe('text')
    expect(pictureOf('video/mp4', [1])).toEqual({ kind: 'none', contentType: 'video/mp4' })
    expect(pictureOf('image/svg+xml;charset=utf-8', [1]).kind).toBe('inline')
  })
})

describe('collections', () => {
  const items = [
    toCollectible({ outpoint: `${txid(1)}.0`, satoshis: 1, lockingScript: card(2, 10) }, 'cards')!,
    toCollectible({ outpoint: `${txid(2)}.0`, satoshis: 1, lockingScript: card(1, 2) }, 'cards')!,
    toCollectible({ outpoint: `${txid(3)}.0`, satoshis: 1, lockingScript: ordScript(someKey(), 'hi', { app: 'Another', type: 'ord', name: 'Zed' }) }, 'cards')!,
    toCollectible({ outpoint: `${txid(2)}.0`, satoshis: 1, lockingScript: card(1, 2) }, 'other basket')!,
  ]
  it('groups once per outpoint, sorts items by number and picks a cover with a picture', () => {
    const groups = groupCollections(items)
    expect(groups).toHaveLength(2)
    const advent = groups.find(group => group.name === 'Seasons greetings calendar')!
    expect(advent.items.map(item => item.number)).toEqual([2, 10])
    expect(advent.cover?.number).toBe(2)
    expect(groups.find(group => group.name === 'Another')!.cover?.name).toBe('Zed')
  })
  it('sorts collections by name or size, and items by number or name', () => {
    const groups = groupCollections(items)
    expect(sortCollections(groups, 'name').map(group => group.name)).toEqual(['Another', 'Seasons greetings calendar'])
    expect(sortCollections(groups, 'count').map(group => group.name)).toEqual(['Seasons greetings calendar', 'Another'])
    expect(sortItems(items.slice(0, 2), 'name').map(item => item.number)).toEqual([2, 10])
  })
  it('searches names, numbers and trait values', () => {
    expect(matchesItem(items[0], '#10')).toBe(true)
    expect(matchesItem(items[0], 'door 2')).toBe(true)
    expect(matchesItem(items[0], '1a2b3c4d')).toBe(true)
    expect(matchesItem(items[0], 'nothing')).toBe(false)
    expect(matchesCollection(groupCollections(items)[0], 'SEASONS')).toBe(true)
  })
  it('browses to the previous and next item without wrapping', () => {
    const list = sortItems(items.slice(0, 2), 'number')
    expect(browse(list, list[0].outpoint)).toMatchObject({ position: 1, previous: undefined, next: list[1] })
    expect(browse(list, list[1].outpoint)).toMatchObject({ position: 2, previous: list[0], next: undefined })
    expect(browse(list, 'missing.0').position).toBe(0)
  })
})

describe('small rules', () => {
  it('scans every basket the wallet has, else the known ones', () => {
    expect(basketsToScan([{ name: 'a' }, { name: 'b', isDeleted: true }, { name: 'a' }, { name: 'p btms tokens' }])).toEqual(['a'])
    expect(basketsToScan(null)).toContain('advent calendar cards')
  })
  it('confirms a burn by the name or the word burn', () => {
    expect(burnConfirmed(' BURN ', 'Door 1')).toBe(true)
    expect(burnConfirmed('door 1', 'Door 1')).toBe(true)
    expect(burnConfirmed('door', 'Door 1')).toBe(false)
    expect(burnConfirmed('', 'Door 1')).toBe(false)
  })
  it('confirms a burn by the word in the page\'s language, or either form of the name', () => {
    expect(burnConfirmed('Quemar', 'Door 1', ['quemar'])).toBe(true)
    expect(burnConfirmed('حرق', 'Door 1', ['حرق'])).toBe(true)
    expect(burnConfirmed('burn', 'Door 1', ['quemar'])).toBe(true)
    expect(burnConfirmed('door 2 · 1bbe9ee1', ['Door 2 · 1bbe9ee1 #15', 'Door 2 · 1bbe9ee1'])).toBe(true)
    expect(burnConfirmed('  ', 'Door 1', ['  '])).toBe(false)
  })
  it('shows an item\'s name without the number shown beside it', () => {
    expect(displayName({ name: 'Door 2 · 1bbe9ee1 #15', number: 15 })).toBe('Door 2 · 1bbe9ee1')
    expect(displayName({ name: 'Pet #007', number: 7 })).toBe('Pet')
    expect(displayName({ name: 'Door 2 #150', number: 15 })).toBe('Door 2 #150')
    expect(displayName({ name: 'Door 2 #115', number: 15 })).toBe('Door 2 #115')
    expect(displayName({ name: '#15', number: 15 })).toBe('#15')
    expect(displayName({ name: 'No number #3', number: undefined })).toBe('No number #3')
  })
  it('capitalises the first letter of a collection name', () => {
    expect(sentenceCase('seasons greetings calendar')).toBe('Seasons greetings calendar')
    expect(sentenceCase(' Pets')).toBe('Pets')
    expect(sentenceCase('ñandú')).toBe('Ñandú')
    expect(sentenceCase('')).toBe('')
  })
  it('estimates a move fee from the output size and rate', () => {
    expect(estimateMoveFee(2, 100)).toBeGreaterThan(30)
    expect(estimateMoveFee(400, 100)).toBeGreaterThan(estimateMoveFee(2, 100))
    expect(estimateMoveFee(2, 0)).toBe(1)
  })
  it('checks delivery messages', () => {
    expect(parseDelivery(JSON.stringify({ type: 'collectible', version: 1, transaction: [1, 2], outputIndex: 0, protocolID: [2, '1sat ordinal transfer'], keyID: 'abc' }))).not.toBeNull()
    expect(parseDelivery({ type: 'collectible', version: 1, transaction: [300], outputIndex: 0, protocolID: [2, 'x'], keyID: 'a' })).toBeNull()
    expect(parseDelivery('nope')).toBeNull()
  })
})

/**
 * A stand-in wallet: it builds a transaction that spends the requested input plus a funding
 * coin of its own, signs its funding coin, applies the page's unlocking script and checks that
 * it really unlocks the collectible (the script interpreter), as the network would.
 */
function standInWallet(owner: ProtoWallet, outputs: Record<string, Array<{ outpoint: string; satoshis: number; lockingScript: string; customInstructions?: string; tags?: string[] }>>, sources: Map<string, Transaction>) {
  const funding = PrivateKey.fromRandom()
  const fundingSource = new Transaction()
  fundingSource.addOutput({ lockingScript: new P2PKH().lock(funding.toAddress()), satoshis: 5000 })
  const calls: { createAction: any[]; signAction: any[]; abortAction: any[]; internalizeAction: any[] } = { createAction: [], signAction: [], abortAction: [], internalizeAction: [] }
  let pending: Transaction | null = null
  const wallet = {
    calls,
    listOutputs: async (args: any) => {
      const rows = outputs[args.basket]
      if (!rows) throw new Error('no such basket')
      const page = rows.slice(args.offset ?? 0, (args.offset ?? 0) + (args.limit ?? 10))
      return { totalOutputs: rows.length, outputs: page.map(row => ({ ...row, spendable: true })) }
    },
    createAction: async (args: any) => {
      calls.createAction.push(args)
      const [id, vout] = args.inputs[0].outpoint.split('.')
      const tx = new Transaction()
      tx.addInput({ sourceTransaction: fundingSource, sourceOutputIndex: 0, unlockingScriptTemplate: new P2PKH().unlock(funding) })
      tx.addInput({ sourceTransaction: sources.get(id)!, sourceOutputIndex: Number(vout) })
      // Ordinals must be first. For Twetch also exercise a wallet adding fee inputs first.
      if (args.inputs[0].unlockingScriptLength === 108) tx.inputs.reverse()
      for (const output of args.outputs) tx.addOutput({ lockingScript: LockingScript.fromHex(output.lockingScript), satoshis: output.satoshis })
      tx.addOutput({ lockingScript: new P2PKH().lock(funding.toAddress()), satoshis: 4800 })
      // As the wallet returns it: unsigned inputs carry empty scripts until signAction.
      for (const input of tx.inputs) input.unlockingScript = new UnlockingScript()
      pending = tx
      return { signableTransaction: { tx: tx.toAtomicBEEF(true), reference: 'ref-1' } }
    },
    signAction: async (args: any) => {
      calls.signAction.push(args)
      const tx = pending!
      for (const [index, spend] of Object.entries(args.spends) as Array<[string, any]>) tx.inputs[Number(index)].unlockingScript = UnlockingScript.fromHex(spend.unlockingScript)
      const index = Number(Object.keys(args.spends)[0])
      const fundingIndex = 1 - index
      const feeInput = tx.inputs[fundingIndex]
      feeInput.unlockingScript = await feeInput.unlockingScriptTemplate!.sign(tx, fundingIndex)
      const input = tx.inputs[index]
      const source = input.sourceTransaction!.outputs[input.sourceOutputIndex]
      const ok = new Spend({ sourceTXID: input.sourceTransaction!.id('hex'), sourceOutputIndex: input.sourceOutputIndex, sourceSatoshis: source.satoshis!, lockingScript: source.lockingScript, transactionVersion: tx.version, otherInputs: [feeInput], outputs: tx.outputs, inputIndex: index, unlockingScript: input.unlockingScript!, inputSequence: input.sequence ?? 0xffffffff, lockTime: tx.lockTime } as any).validate()
      if (!ok) throw new Error('script failed')
      return { txid: tx.id('hex'), tx: tx.toAtomicBEEF(true) }
    },
    abortAction: async (args: any) => { calls.abortAction.push(args); return { aborted: true } },
    internalizeAction: async (args: any) => { calls.internalizeAction.push(args); return { accepted: true } },
    createSignature: (args: any) => owner.createSignature(args),
    getPublicKey: (args: any) => owner.getPublicKey(args),
  }
  return wallet as unknown as WalletInterface & { calls: typeof calls }
}

async function heldCard() {
  const server = new ProtoWallet(PrivateKey.fromRandom())
  const player = new ProtoWallet(PrivateKey.fromRandom())
  const serverKey = (await server.getPublicKey({ identityKey: true })).publicKey
  const playerKey = (await player.getPublicKey({ identityKey: true })).publicKey
  const { publicKey: owner } = await server.getPublicKey({ protocolID: [2, 'advent calendar card'], keyID: 'art 3', counterparty: playerKey, forSelf: false })
  const script = ordScript(owner, `b://${'ab'.repeat(32)}`, { app: 'seasons greetings calendar', type: 'ord', name: 'Door 3 · art #3', edition: '3' })
  const source = new Transaction()
  source.addOutput({ lockingScript: LockingScript.fromHex(script), satoshis: 1 })
  const id = source.id('hex')
  const row = { outpoint: `${id}.0`, satoshis: 1, lockingScript: script, customInstructions: JSON.stringify({ protocolID: [2, 'advent calendar card'], keyID: 'art 3', counterparty: serverKey }) }
  const wallet = standInWallet(player, { 'advent calendar cards': [row], default: [] }, new Map([[id, source]]))
  const [item] = (await loadCollectibles(wallet, 'admin', { findOutputBaskets: async () => [{ name: 'default' }, { name: 'advent calendar cards' }] })).items
  return { wallet, item: item as Collectible, playerKey }
}

describe('send and burn, end to end against a stand-in wallet', () => {
  it('finds the card in its basket', async () => {
    const { item } = await heldCard()
    expect(item.name).toBe('Door 3 · art #3')
    expect(item.unlock).not.toBeNull()
  })

  it('burns it to the genesis address, labelled, with a valid signature', async () => {
    const { wallet, item } = await heldCard()
    const result = await burnCollectible({ wallet, originator: 'admin', item })
    expect(result.txid).toMatch(/^[0-9a-f]{64}$/)
    const args = wallet.calls.createAction[0]
    expect(args.labels).toEqual(['collectible burn'])
    expect(args.inputs[0]).toMatchObject({ outpoint: item.outpoint, unlockingScriptLength: 108 })
    expect(args.outputs[0]).toMatchObject({ lockingScript: '76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac', satoshis: 1 })
  })

  it('sends it to an address: same collectible, locked to that address', async () => {
    const { wallet, item } = await heldCard()
    const to = PrivateKey.fromRandom()
    await sendToAddress({ wallet, originator: 'admin', item, address: to.toAddress() })
    const output = wallet.calls.createAction[0].outputs[0]
    expect(output.satoshis).toBe(1)
    const parsed = parseOrdinal(output.lockingScript)!
    expect(parsed.pubKeyHash).toBe(Utils.toHex(to.toPublicKey().toHash() as number[]))
    expect(parsed.map.name).toBe('Door 3 · art #3')
    expect(wallet.calls.createAction[0].labels).toEqual(['collectible send'])
  })

  it('sends it to a wallet identity, and that wallet takes it in and can move it on', async () => {
    const { wallet, item, playerKey } = await heldCard()
    const friend = new ProtoWallet(PrivateKey.fromRandom())
    const friendKey = (await friend.getPublicKey({ identityKey: true })).publicKey
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient: friendKey })
    expect(sent.delivery.protocolID).toEqual([2, '1sat ordinal transfer'])

    const messages = [{ messageId: 'm1', sender: playerKey, body: JSON.stringify(sent.delivery) }, { messageId: 'junk', sender: playerKey, body: 'hello' }]
    const acknowledged: string[] = []
    const inbox = { listMessages: async () => messages, acknowledgeMessage: async ({ messageIds }: { messageIds: string[] }) => { acknowledged.push(...messageIds) } }
    const friendWallet = standInWallet(friend, {}, new Map())
    expect(await receiveCollectibles({ wallet: friendWallet, originator: 'admin', inbox })).toBe(1)
    expect(acknowledged.sort()).toEqual(['junk', 'm1'])
    const intake = friendWallet.calls.internalizeAction[0]
    expect(intake.outputs[0].protocol).toBe('basket insertion')
    expect(intake.outputs[0].insertionRemittance.basket).toBe('collectibles')
    expect(intake.labels).toEqual(['collectible received'])

    // The friend's wallet can sign it with what it stored.
    const unlock = parseUnlockParams(intake.outputs[0].insertionRemittance.customInstructions)!
    const tx = Transaction.fromAtomicBEEF(sent.delivery.transaction)
    const { publicKey } = await friend.getPublicKey({ ...unlock, forSelf: true })
    expect(parseOrdinal(tx.outputs[sent.delivery.outputIndex].lockingScript.toHex())!.pubKeyHash).toBe(Utils.toHex(PublicKey.fromString(publicKey).toHash() as number[]))
  })

  it("doesn't take in a delivery locked to someone else", async () => {
    const { wallet, item, playerKey } = await heldCard()
    const friendKey = (await new ProtoWallet(PrivateKey.fromRandom()).getPublicKey({ identityKey: true })).publicKey
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient: friendKey })
    const stranger = standInWallet(new ProtoWallet(PrivateKey.fromRandom()), {}, new Map())
    const inbox = { listMessages: async () => [{ messageId: 'm1', sender: playerKey, body: sent.delivery }], acknowledgeMessage: async () => undefined }
    expect(await receiveCollectibles({ wallet: stranger, originator: 'admin', inbox })).toBe(0)
    expect(stranger.calls.internalizeAction).toHaveLength(0)
  })

  it('releases the coins when signing fails, and never moves a card it cannot sign', async () => {
    const { wallet, item } = await heldCard()
    const wrong = { ...item, unlock: { ...item.unlock!, keyID: 'other' } }
    await expect(burnCollectible({ wallet, originator: 'admin', item: wrong })).rejects.toThrow()
    expect(wallet.calls.abortAction).toEqual([{ reference: 'ref-1' }])
    expect(wallet.calls.signAction).toHaveLength(0)
    await expect(burnCollectible({ wallet, originator: 'admin', item: { ...item, unlock: null } })).rejects.toThrow()
  })

  it('keeps undelivered sends until they go through', async () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    const delivery = { type: 'collectible' as const, version: 1 as const, transaction: [1], outputIndex: 0, protocolID: [2, '1sat ordinal transfer'] as [number, string], keyID: 'k' }
    writeOutbox(storage, 'k', [{ recipient: someKey(), delivery, txid: txid(1), createdAt: 1 }])
    const rows = readOutbox(storage, 'k')
    expect(rows).toHaveLength(1)
    expect(await retryOutbox({ sendMessage: async () => { throw new Error('offline') } }, rows)).toHaveLength(1)
    expect(await retryOutbox({ sendMessage: async () => ({}) }, rows)).toHaveLength(0)
    writeOutbox(storage, 'k', [])
    expect(store.has('k')).toBe(false)
  })
})

describe('traitSize', () => {
  it('shows short values big, words medium, longer values at reading size', async () => {
    const { traitSize } = await import('../src/lib/pages/Dashboard/Collectibles/collectiblesModel')
    expect(traitSize('1')).toBe('big')
    expect(traitSize('15')).toBe('big')
    expect(traitSize(' 365 ')).toBe('big')
    expect(traitSize('Gold')).toBe('medium')
    expect(traitSize('2026-12-01')).toBe('normal')
    expect(traitSize('Snowy village')).toBe('normal')
    expect(traitSize('雪の村')).toBe('big')
  })
})

describe('trait values that are references', () => {
  it('tells identifiers and addresses from descriptions', async () => {
    const { classifyTraitValue, splitTraits, traitLabel, shortId } = await import('../src/lib/pages/Dashboard/Collectibles/collectiblesModel')
    const txid = 'b266ea0d2bc033758762be1e618e772301cf5ed8cc99d50ca702858422b4067d'
    expect(classifyTraitValue('f6b7147a-f15f-4a13-9daf-92bc60ce8040').kind).toBe('uuid')
    expect(classifyTraitValue(txid)).toEqual({ kind: 'txid', txid })
    expect(classifyTraitValue(`${txid}_0`)).toEqual({ kind: 'outpoint', txid, vout: 0 })
    expect(classifyTraitValue(`${txid}.2`)).toEqual({ kind: 'outpoint', txid, vout: 2 })
    expect(classifyTraitValue(`02${txid}`).kind).toBe('pubkey')
    expect(classifyTraitValue('https://example.com/a').kind).toBe('url')
    expect(classifyTraitValue('Door 1').kind).toBe('text')
    expect(classifyTraitValue('15').kind).toBe('text')
    expect(classifyTraitValue('deadbeef').kind).toBe('text')
    const { described, references } = splitTraits([['door', '1'], ['artworkId', 'f6b7147a-f15f-4a13-9daf-92bc60ce8040']])
    expect(described).toEqual([['door', '1']])
    expect(references.map(([key]) => key)).toEqual(['artworkId'])
    expect(traitLabel('artworkId')).toBe('Artwork ID')
    expect(traitLabel('mint_number')).toBe('Mint number')
    expect(traitLabel('Door')).toBe('Door')
    expect(shortId('f6b7147a-f15f-4a13-9daf-92bc60ce8040')).toBe('f6b714…8040')
  })
})

describe('chosen collection covers', () => {
  it('uses the chosen item while it is still in the collection, else the usual cover', async () => {
    const { withCovers, isChosenCover } = await import('../src/lib/pages/Dashboard/Collectibles/coverChoice')
    const a = { outpoint: 'a.0' } as any, b = { outpoint: 'b.0' } as any
    const collection = { id: 'c1', name: 'C', items: [a, b], cover: a } as any
    expect(withCovers([collection], 'main', { 'main:c1': 'b.0' })[0].cover).toBe(b)
    expect(withCovers([collection], 'main', { 'main:c1': 'gone.0' })[0].cover).toBe(a)
    expect(withCovers([collection], 'test', { 'main:c1': 'b.0' })[0].cover).toBe(a)
    expect(isChosenCover(collection, 'main', { 'main:c1': 'b.0' })).toBe(true)
    expect(isChosenCover(collection, 'main', { 'main:c1': 'gone.0' })).toBe(false)
  })

  it('keeps a delivery when checking it fails on our side, and clears one that is not ours', async () => {
    const { wallet, item, playerKey } = await heldCard()
    const friend = new ProtoWallet(PrivateKey.fromRandom())
    const friendKey = (await friend.getPublicKey({ identityKey: true })).publicKey
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient: friendKey })
    const acknowledged: string[] = []
    const inbox = { listMessages: async () => [{ messageId: 'm1', sender: playerKey, body: JSON.stringify(sent.delivery) }], acknowledgeMessage: async ({ messageIds }: { messageIds: string[] }) => { acknowledged.push(...messageIds) } }
    // The wallet can't derive the key right now: the message holds the only key id, so it stays.
    const busy = standInWallet(friend, {}, new Map()) as any
    busy.getPublicKey = async () => { throw new Error('busy') }
    expect(await receiveCollectibles({ wallet: busy, originator: 'admin', inbox })).toBe(0)
    expect(acknowledged).toEqual([])
    // Provably someone else's: cleared.
    const stranger = standInWallet(new ProtoWallet(PrivateKey.fromRandom()), {}, new Map())
    expect(await receiveCollectibles({ wallet: stranger, originator: 'admin', inbox })).toBe(0)
    expect(acknowledged).toEqual(['m1'])
  })

  it('clears a delivery the wallet keeps refusing only after several tries over a week', async () => {
    const { wallet, item, playerKey } = await heldCard()
    const friend = new ProtoWallet(PrivateKey.fromRandom())
    const friendKey = (await friend.getPublicKey({ identityKey: true })).publicKey
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient: friendKey })
    const acknowledged: string[] = []
    const inbox = { listMessages: async () => [{ messageId: 'm1', sender: playerKey, body: JSON.stringify(sent.delivery) }], acknowledgeMessage: async ({ messageIds }: { messageIds: string[] }) => { acknowledged.push(...messageIds) } }
    const refusing = standInWallet(friend, {}, new Map()) as any
    refusing.internalizeAction = async () => { throw new Error('invalid BEEF') }
    const rows = new Map<string, { count: number; first: number }>()
    const attempts: IntakeAttempts = { get: id => rows.get(id), set: (id, v) => { rows.set(id, v) }, delete: id => { rows.delete(id) } }
    let clock = 1_000_000
    for (let i = 0; i < MAX_INTAKE_ATTEMPTS + 2; i++) await receiveCollectibles({ wallet: refusing, originator: 'admin', inbox, attempts, now: () => clock })
    // Many tries, but all at once: still kept.
    expect(acknowledged).toEqual([])
    clock += MIN_INTAKE_SPAN_MS
    await receiveCollectibles({ wallet: refusing, originator: 'admin', inbox, attempts, now: () => clock })
    expect(acknowledged).toEqual(['m1'])
    expect(rows.size).toBe(0)
  })

  it('never loses the key id when the sent transaction cannot be read back', async () => {
    const { wallet, item } = await heldCard()
    const friendKey = (await new ProtoWallet(PrivateKey.fromRandom()).getPublicKey({ identityKey: true })).publicKey
    const sign = wallet.signAction.bind(wallet)
    let sentTx: number[] = []
    ;(wallet as any).signAction = async (args: any) => { const result = await sign(args); sentTx = result.tx as number[]; return { txid: result.txid } }
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient: friendKey })
    expect(sent.delivery).toBeUndefined()
    expect(sent.draft.keyID).toBeTruthy()
    // Kept in the outbox as a draft; built and delivered once the transaction can be fetched.
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
    writeOutbox(storage, 'k', [{ recipient: friendKey, draft: sent.draft, txid: sent.txid, createdAt: 1 }])
    const rows = readOutbox(storage, 'k')
    expect(rows).toHaveLength(1)
    const messages: any[] = []
    const inbox = { sendMessage: async (message: any) => { messages.push(message) } }
    expect(await retryOutbox(inbox, rows, async () => { throw new Error('not indexed yet') })).toHaveLength(1)
    expect(messages).toHaveLength(0)
    expect(await retryOutbox(inbox, rows, async () => sentTx)).toHaveLength(0)
    const delivery = JSON.parse(messages[0].body)
    expect(delivery.keyID).toBe(sent.draft.keyID)
    expect(Transaction.fromAtomicBEEF(delivery.transaction).outputs[delivery.outputIndex].lockingScript.toHex()).toBe(sent.draft.lockingScript)
  })

  it('releases the coins when the wallet refuses to send', async () => {
    const { wallet, item } = await heldCard()
    ;(wallet as any).signAction = async () => { throw new Error('double spend') }
    await expect(burnCollectible({ wallet, originator: 'admin', item })).rejects.toThrow('double spend')
    expect(wallet.calls.abortAction).toEqual([{ reference: 'ref-1' }])
  })
})

describe('Twetch transfers', () => {
  const contract = '032d07205bb89fc56081925a9cfa6a486a4f32d2620e7c4812a43b79a2c554a7'
  const token = { contract, number: 1469 }
  const image = 'b://' + 'ab'.repeat(32)
  const metadata = hex(JSON.stringify({ title: 'Apu Foxes #1469', number: 1469, image, rank: 24310, attributes: [{ trait_type: 'Fox', value: 'Black Fox' }] }))
  const scriptFor = (address: string) => LockingScript.fromASM('OP_HASH160 429120f9aeed632208576f2d8084ef77e6ec9ef5 OP_EQUALVERIFY ' + new P2PKH().lock(address).toASM() + ' OP_RETURN ' + metadata)
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  async function fixture(satoshis = 546) {
    const owner = new ProtoWallet(PrivateKey.fromRandom())
    const sources = new Map<string, Transaction>()
    const rows = []
    const wallet = standInWallet(owner, { collectibles: rows }, sources)
    const address = await twetchAddress(wallet, 'admin')
    const source = new Transaction()
    source.addOutput({ lockingScript: scriptFor(address), satoshis })
    const id = source.id('hex')
    sources.set(id, source)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ currentOutpoint: id + ':0', events: [{ kind: 'mint', txid: id }] })))
    const woc = vi.spyOn(wocFetch, 'fetch').mockImplementation(async url => {
      const tx = sources.get(url.split('/tx/')[1].split('/')[0])
      if (url.endsWith('/spent')) return new Response('Not Found', { status: 404 })
      return new Response(Utils.toHex(tx!.toBEEF(true)))
    })
    expect(await importTwetch(wallet, 'admin', token)).toBe(true)
    const { customInstructions } = wallet.calls.internalizeAction[0].outputs[0].insertionRemittance
    rows.push({ outpoint: id + '.0', satoshis, lockingScript: source.outputs[0].lockingScript.toHex(), customInstructions })
    const [item] = (await loadCollectibles(wallet, 'admin', null)).items
    return { wallet, owner, item, rows, woc, source, sources }
  }

  it('binds links and exact script pushes to the collection', () => {
    expect(marketToken('https://twetch.com/market/' + contract + '?token=1469')).toEqual(token)
    expect(marketToken('https://twetch.com.example/market/' + contract + '?token=1469')).toBeNull()
    const script = scriptFor(PrivateKey.fromRandom().toAddress()).toHex()
    expect(parseTwetch(script, contract)?.title).toBe('Apu Foxes #1469')
    expect(parseTwetch(script, 'ff'.repeat(32))).toBeNull()
    expect(parseTwetch(script + '00', contract)).toBeNull()
    expect(parseTwetch(script.slice(0, -2), contract)).toBeNull()
  })

  it('checks ownership, rejects copied metadata and keeps mainnet tokens off testnet', async () => {
    const { wallet, item, rows } = await fixture()
    expect(item.picture).toEqual({ kind: 'b', txid: image.slice(4) })
    expect(item.traits).toContainEqual(['Fox', 'Black Fox'])
    rows.push({ ...rows[0], outpoint: txid(32) + '.0' })
    expect((await loadCollectibles(wallet, 'admin', null)).items).toEqual([item])
    expect((await loadCollectibles(wallet, 'admin', null, 'test')).items).toEqual([])
    const other = standInWallet(new ProtoWallet(PrivateKey.fromRandom()), {}, new Map())
    expect(await importTwetch(other, 'admin', token)).toBe(false)
    expect(other.calls.internalizeAction).toHaveLength(0)
  })

  it('signs both locks and changes only the owner, including on tokens worth more than 546 sats', async () => {
    const { wallet, item } = await fixture(2180)
    const address = PrivateKey.fromRandom().toAddress()
    await sendToAddress({ wallet, originator: 'admin', item, address })
    const args = wallet.calls.createAction[0]
    expect(args.inputs[0].unlockingScriptLength).toBe(141)
    expect(args.outputs[0]).toMatchObject({ lockingScript: scriptFor(address).toHex(), satoshis: 2180 })
    expect(wallet.calls.signAction[0].spends[1].unlockingScript.endsWith('20' + contract)).toBe(true)
  })

  it('burns the full token value as plain P2PKH to genesis', async () => {
    const { wallet, item } = await fixture()
    await burnCollectible({ wallet, originator: 'admin', item })
    expect(wallet.calls.createAction[0].outputs[0]).toMatchObject({ lockingScript: '76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac', satoshis: 546 })
  })

  it('refuses ambiguous successors and burns when following the index', async () => {
    for (const copies of [0, 2]) {
      const { source, sources, woc } = await fixture()
      const spend = new Transaction()
      spend.addInput({ sourceTransaction: source, sourceOutputIndex: 0, unlockingScript: new UnlockingScript() })
      spend.addOutput({ lockingScript: new P2PKH().lock(PrivateKey.fromRandom().toAddress()), satoshis: 546 })
      for (let i = 0; i < copies; i++) spend.addOutput({ lockingScript: scriptFor(PrivateKey.fromRandom().toAddress()), satoshis: 546 })
      sources.set(spend.id('hex'), spend)
      const fetchTx = woc.getMockImplementation()!
      woc.mockImplementation(async url => url.endsWith('/spent') ? Response.json({ txid: spend.id('hex') }) : fetchTx(url))
      await expect(locateTwetch(token)).rejects.toThrow('burned or ambiguous')
      woc.mockRestore()
    }
  })

  it('follows an external spend beyond the index and lets the recipient move it again', async () => {
    const { wallet, item, sources, owner, woc } = await fixture()
    const friend = new ProtoWallet(PrivateKey.fromRandom())
    const recipient = (await friend.getPublicKey({ identityKey: true })).publicKey
    const sender = (await owner.getPublicKey({ identityKey: true })).publicKey
    const sent = await sendToIdentity({ wallet, originator: 'admin', item, recipient })
    expect(sent.delivery?.protocolID).toEqual([2, 'sigil transfer'])
    expect(sent.delivery?.contract).toBe(contract)
    const tx = Transaction.fromAtomicBEEF(sent.delivery!.transaction)
    sources.set(sent.txid, tx)
    const fetchTx = woc.getMockImplementation()!
    woc.mockImplementation(async url => url.endsWith(item.txid + '/0/spent') ? Response.json({ txid: sent.txid }) : fetchTx(url))
    const rows = []
    const receiver = standInWallet(friend, { collectibles: rows }, sources)
    const inbox = { listMessages: async () => [{ messageId: '1', sender, body: sent.delivery }], acknowledgeMessage: vi.fn() }
    expect(await receiveCollectibles({ wallet: receiver, originator: 'admin', inbox })).toBe(1)
    const { customInstructions } = receiver.calls.internalizeAction[0].outputs[0].insertionRemittance
    rows.push({ outpoint: sent.txid + '.0', satoshis: 546, lockingScript: tx.outputs[0].lockingScript.toHex(), customInstructions })
    const [received] = (await loadCollectibles(receiver, 'admin', null)).items
    await burnCollectible({ wallet: receiver, originator: 'admin', item: received })
    expect(receiver.calls.signAction).toHaveLength(1)
    await expect(locateTwetch({ ...token, number: 1 })).rejects.toThrow('does not match')
  })
})
