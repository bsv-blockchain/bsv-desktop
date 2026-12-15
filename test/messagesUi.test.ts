/**
 * The Messages screens' pure helpers (src/lib/pages/Dashboard/Messages/messagesModel.ts): how the
 * sidebar sorts chats, which workspace is open, the Threads view's order, reaction pills, the @
 * picker's people, "5 min ago", the emoji grid's keys, the composer's shortcuts, channel links and
 * the link dialog's address.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  agoParts, channelLinkUrl, excerpt, gridMove, groupThreads, mentionCandidates, parseChannelLink, pickRail, railCounts, railOf, reactionPills, reactorNames,
  requestKind, shortcutAction, sortChats, storageFrequentStore, withScheme, workspaceOf, DMS, LINK_DAYS, type ChatLike,
  centreSquare, encodeUnder, hasAgentDevice, lastEditable, messageView, splitAgents, toggleDefault, oneAtATime, ICON_QUALITIES, editSource,
  chosenLabel, looksAlike, nameSkeleton, paymentView, sameParts, linkHost,
} from '../src/lib/pages/Dashboard/Messages/messagesModel'
import { frequentEmoji, noteEmojiUse, DEFAULT_FREQUENT } from '../src/lib/services/messaging/emoji'
import { encodeMentions } from '../src/lib/services/messaging/format'
import { parseCommand, readInput } from '../src/lib/services/messaging/commands'
import { walletReceived, PLACEHOLDER_SENDER } from '../src/lib/utils/incomingPayment'
import { commandAssist, errorText, fiatLabel, helpSections, localResponse, openRequests, pushResponse, ratesFrom, recheckRequest, requestStatus, resolveRecipient, satsLabel, usageArgs, type LocalResponse } from '../src/lib/pages/Dashboard/Messages/commandModel'
import { abandonPayInChat, cardBody, cardsDue, payInChat, postChatCards, takeChatPayment } from '../src/lib/services/messaging/chatPayments'
import { addToOutbox, markOutboxCarded, markOutboxDelivered, outboxStorageKey, readOutbox, undeliveredTo } from '../src/lib/pages/Dashboard/Payments/outbox'
import type { OutgoingPayment } from '../src/lib/pages/Dashboard/Payments/messageBoxPayments'
import { parseInviteLink, sharedSpaces } from '../src/lib/services/messaging/spaces'

const WS = '11111111-1111-4111-8111-111111111111'
const WS2 = '22222222-2222-4222-8222-222222222222'
const CH = '33333333-3333-4333-8333-333333333333'
const ME = `02${'a'.repeat(64)}`
const ANN = `03${'b'.repeat(64)}`
const BOB = `02${'c'.repeat(64)}`

const chat = (over: Partial<ChatLike> & { id: string }): ChatLike => ({ kind: 'dm', state: 'active', lastAt: '2026-01-01T00:00:00.000Z', unread: 0, ...over })

describe('the sidebar', () => {
  test('sorts workspaces and channels by name and DMs newest first', () => {
    const sorted = sortChats([
      chat({ id: 'd1', lastAt: '2026-01-01T00:00:00.000Z' }),
      chat({ id: 'w2', kind: 'workspace', x: { name: 'Zeta' } }),
      chat({ id: 'c2', kind: 'channel', x: { ws: WS, name: 'random' } }),
      chat({ id: 'd2', lastAt: '2026-02-01T00:00:00.000Z' }),
      chat({ id: 'w1', kind: 'workspace', x: { name: 'alpha' } }),
      chat({ id: 'c1', kind: 'channel', x: { ws: WS, name: 'general' } }),
      chat({ id: 'c3', kind: 'channel', state: 'joining', name: 'design', space: { kind: 'channel', ws: WS2 } }),
    ])
    expect(sorted.workspaces.map(c => c.id)).toEqual(['w1', 'w2'])
    expect(sorted.channels.get(WS)!.map(c => c.id)).toEqual(['c1', 'c2'])
    expect(sorted.channels.get(WS2)!.map(c => c.id)).toEqual(['c3'])
    expect(sorted.dms.map(c => c.id)).toEqual(['d2', 'd1'])
  })

  test('a channel belongs to its state\'s workspace, or the one it was joined from', () => {
    expect(workspaceOf(chat({ id: 'a', kind: 'channel', x: { ws: WS, name: 'x' } }))).toBe(WS)
    expect(workspaceOf(chat({ id: 'b', kind: 'channel', space: { kind: 'channel', ws: WS2 } }))).toBe(WS2)
    expect(workspaceOf(chat({ id: 'c' }))).toBeUndefined()
  })

  test('requests say what they invite to', () => {
    expect(requestKind(chat({ id: 'a', state: 'request', kind: 'workspace' }))).toBe('workspace')
    expect(requestKind(chat({ id: 'b', state: 'request', space: { kind: 'channel', ws: WS } }))).toBe('channel')
    expect(requestKind(chat({ id: 'c', state: 'request' }))).toBe('dm')
  })
})

describe('the rail', () => {
  const ids = [WS, WS2]

  test('each chat lives under one item: DMs and requests under Direct messages, channels under their workspace', () => {
    expect(railOf(chat({ id: 'd' }), ids)).toBe(DMS)
    expect(railOf(chat({ id: 'r', state: 'request', kind: 'workspace' }), ids)).toBe(DMS)
    expect(railOf(chat({ id: 'r2', state: 'request', space: { kind: 'channel', ws: WS } }), ids)).toBe(DMS)
    expect(railOf(chat({ id: 'c', kind: 'channel', x: { ws: WS2, name: 'x' } }), ids)).toBe(WS2)
    expect(railOf(chat({ id: 'j', kind: 'channel', state: 'joining', space: { kind: 'channel', ws: WS } }), ids)).toBe(WS)
    expect(railOf(chat({ id: WS, kind: 'workspace' }), ids)).toBe(WS)
    expect(railOf(undefined, ids)).toBeUndefined()
  })

  test('a channel of a workspace you are not in stays reachable under Direct messages', () => {
    const outside = '44444444-4444-4444-8444-444444444444'
    expect(railOf(chat({ id: 'c', kind: 'channel', x: { ws: outside, name: 'x' } }), ids)).toBe(DMS)
    expect(railOf(chat({ id: 'c', kind: 'channel', x: { name: 'x' } }), ids)).toBe(DMS)
  })

  test('the picked item: the open chat\'s, else the stored one while it exists, else Direct messages', () => {
    expect(pickRail(ids, WS2, WS)).toBe(WS)
    expect(pickRail(ids, WS2, DMS)).toBe(DMS)
    expect(pickRail(ids, WS2)).toBe(WS2)
    expect(pickRail(ids, DMS)).toBe(DMS)
    expect(pickRail(ids, 'left-workspace')).toBe(DMS)
    expect(pickRail(ids, null, 'gone')).toBe(DMS)
    expect(pickRail([], WS)).toBe(DMS)
  })

  test('unread per item: DMs with requests, workspaces with their channels and knocks, muted left out', () => {
    const counts = railCounts([
      chat({ id: 'd1', unread: 2 }),
      chat({ id: 'd2', unread: 4, muted: true }),
      chat({ id: 'c1', kind: 'channel', x: { ws: WS, name: 'a' }, unread: 3 }),
      chat({ id: 'c2', kind: 'channel', x: { ws: WS, name: 'b' }, unread: 1 }),
      chat({ id: 'c3', kind: 'channel', x: { ws: WS2, name: 'c' }, unread: 5, muted: true }),
      chat({ id: 'c4', kind: 'channel', x: { ws: '44444444-4444-4444-8444-444444444444', name: 'd' }, unread: 1 }),
      chat({ id: WS, kind: 'workspace' }),
      chat({ id: WS2, kind: 'workspace', knocks: [{}, {}] }),
    ], 3, ids)
    expect(counts.dms).toBe(2 + 3 + 1)
    expect(counts.workspaces.get(WS)).toBe(4)
    expect(counts.workspaces.get(WS2)).toBe(2)
  })

  test('a workspace with nothing new counts 0', () => {
    expect(railCounts([chat({ id: WS, kind: 'workspace' })], 0, [WS]).workspaces.get(WS)).toBe(0)
  })

  test('arrow keys move through the rail\'s items (a one-column grid)', () => {
    expect(gridMove(0, 'ArrowDown', 1, 4)).toBe(1)
    expect(gridMove(3, 'ArrowDown', 1, 4)).toBe(3)
    expect(gridMove(2, 'ArrowUp', 1, 4)).toBe(1)
    expect(gridMove(2, 'End', 1, 4)).toBe(3)
  })
})

describe('the Threads view', () => {
  test('groups by chat, unread first, then newest', () => {
    const groups = groupThreads([
      { chat: 'a', parent: 'a1', unread: 0, lastAt: '2026-03-01T00:00:00.000Z' },
      { chat: 'b', parent: 'b1', unread: 0, lastAt: '2026-01-01T00:00:00.000Z' },
      { chat: 'b', parent: 'b2', unread: 2, lastAt: '2025-12-01T00:00:00.000Z' },
      { chat: 'c', parent: 'c1', unread: 0, lastAt: '2026-02-01T00:00:00.000Z' },
      { chat: 'a', parent: 'a2', unread: 0, lastAt: '2026-04-01T00:00:00.000Z' },
    ])
    expect(groups.map(g => g.chat)).toEqual(['b', 'a', 'c'])
    expect(groups[0].unread).toBe(2)
    expect(groups[0].threads.map(t => t.parent)).toEqual(['b2', 'b1'])
    expect(groups[1].threads.map(t => t.parent)).toEqual(['a2', 'a1'])
  })
})

describe('reactions', () => {
  test('pills: count, whether you reacted, empty ones skipped', () => {
    expect(reactionPills({ '👍': [ANN, ME], '🎉': [], '❤️': [BOB] }, ME)).toEqual([
      { emoji: '👍', count: 2, mine: true, people: [ANN, ME] },
      { emoji: '❤️', count: 1, mine: false, people: [BOB] },
    ])
    expect(reactionPills(undefined, ME)).toEqual([])
  })

  test('who reacted: you first, then names, then +N', () => {
    const nameOf = (p: string) => (p === ANN ? 'Ann' : p === BOB ? 'Bob' : '?')
    expect(reactorNames([ANN, ME, BOB], ME, nameOf, 'You')).toBe('You, Ann, Bob')
    expect(reactorNames([ANN, ME, BOB], ME, nameOf, 'You', 2)).toBe('You, Ann +1')
  })
})

describe('mentions', () => {
  const nameOf = (p: string) => (p === ANN ? 'Ann Lee' : p === BOB ? 'Bob' : 'Me')
  test('offers the chat\'s people but not you, matching any word\'s start', () => {
    expect(mentionCandidates([ME, ANN, BOB], ME, '', nameOf).map(c => c.name)).toEqual(['Ann Lee', 'Bob'])
    expect(mentionCandidates([ME, ANN, BOB], ME, 'le', nameOf)).toEqual([{ who: ANN, name: 'Ann Lee' }])
    expect(mentionCandidates([ME, ANN, BOB], ME, 'b', nameOf).map(c => c.name)).toEqual(['Bob'])
    expect(mentionCandidates([ME, ANN, BOB], ME, 'zz', nameOf)).toEqual([])
  })
  test('name starts rank before word starts', () => {
    const names = (p: string) => (p === ANN ? 'Sam Bo' : 'Bo')
    expect(mentionCandidates([ANN, BOB], ME, 'bo', names).map(c => c.name)).toEqual(['Bo', 'Sam Bo'])
  })
})

describe('times and text', () => {
  const now = Date.parse('2026-06-10T12:00:00.000Z')
  test('how long ago', () => {
    expect(agoParts('2026-06-10T11:59:30.000Z', now)).toEqual({ value: 0, unit: 'second' })
    expect(agoParts('2026-06-10T11:55:00.000Z', now)).toEqual({ value: -5, unit: 'minute' })
    expect(agoParts('2026-06-10T09:00:00.000Z', now)).toEqual({ value: -3, unit: 'hour' })
    expect(agoParts('2026-06-09T09:00:00.000Z', now)).toEqual({ value: -1, unit: 'day' })
    expect(agoParts('2026-05-20T12:00:00.000Z', now)).toEqual({ value: -3, unit: 'week' })
    expect(agoParts('2025-06-01T12:00:00.000Z', now)).toEqual({ value: -1, unit: 'year' })
    expect(agoParts('not a date', now)).toEqual({ value: 0, unit: 'second' })
  })
  test('excerpt: one line, cut with an ellipsis', () => {
    expect(excerpt('hello\n  there')).toBe('hello there')
    expect(excerpt('abcdefghij', 6)).toBe('abcde…')
  })
})

describe('the emoji grid', () => {
  test('arrow keys move within the grid and stop at its edges', () => {
    expect(gridMove(0, 'ArrowRight', 9, 20)).toBe(1)
    expect(gridMove(0, 'ArrowLeft', 9, 20)).toBe(0)
    expect(gridMove(3, 'ArrowDown', 9, 20)).toBe(12)
    expect(gridMove(15, 'ArrowDown', 9, 20)).toBe(15)
    expect(gridMove(12, 'ArrowUp', 9, 20)).toBe(3)
    expect(gridMove(5, 'Home', 9, 20)).toBe(0)
    expect(gridMove(5, 'End', 9, 20)).toBe(19)
    expect(gridMove(5, 'a', 9, 20)).toBeUndefined()
    expect(gridMove(0, 'ArrowRight', 9, 0)).toBeUndefined()
  })

  test('frequent emoji are kept per key in storage, and bad values are ignored', () => {
    const data = new Map<string, string>()
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
    const store = storageFrequentStore(storage, 'k1')
    expect(frequentEmoji(store)).toEqual(DEFAULT_FREQUENT.slice(0, 16))
    noteEmojiUse(store, '🦄'); noteEmojiUse(store, '🦄'); noteEmojiUse(store, '🔥')
    expect(frequentEmoji(store).slice(0, 2)).toEqual(['🦄', '🔥'])
    expect(frequentEmoji(storageFrequentStore(storage, 'k2'))[0]).toBe(DEFAULT_FREQUENT[0])
    data.set('k3', '{"👍":"x","🙂":-1,"✅":3}')
    expect(storageFrequentStore(storage, 'k3').get()).toEqual({ '✅': 3 })
    data.set('k4', 'not json')
    expect(storageFrequentStore(storage, 'k4').get()).toBeNull()
    expect(storageFrequentStore(undefined, 'k5').get()).toBeNull()
  })
})

describe('the composer', () => {
  const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods })
  test('⌘B / ⌘I / ⌘⇧X on a Mac, Ctrl elsewhere', () => {
    expect(shortcutAction(key('b', { metaKey: true }), true)).toBe('bold')
    expect(shortcutAction(key('I', { metaKey: true }), true)).toBe('italic')
    expect(shortcutAction(key('X', { metaKey: true, shiftKey: true }), true)).toBe('strike')
    expect(shortcutAction(key('b', { ctrlKey: true }), true)).toBeUndefined()
    expect(shortcutAction(key('b', { ctrlKey: true }), false)).toBe('bold')
    expect(shortcutAction(key('x', { ctrlKey: true }), false)).toBeUndefined()
    expect(shortcutAction(key('b'), false)).toBeUndefined()
  })
  test('the link dialog adds https:// to a bare address', () => {
    expect(withScheme('bsvb.tech/x')).toBe('https://bsvb.tech/x')
    expect(withScheme(' https://a.b ')).toBe('https://a.b')
    expect(withScheme('javascript:alert(1)')).toBe('javascript:alert(1)')
  })
})

describe('links', () => {
  test('a channel link reads back, and isn\'t an invite link', () => {
    const url = channelLinkUrl(WS, CH)
    expect(parseChannelLink(`  ${url}  `)).toEqual({ ws: WS, chat: CH })
    expect(parseInviteLink(url)).toBeUndefined()
    expect(parseChannelLink('bsv-browser://channel?w=nope&c=nope')).toBeUndefined()
    expect(parseChannelLink('https://example.com')).toBeUndefined()
  })
  test('invite links last 7 days, 30 days or until stopped', () => {
    expect(LINK_DAYS).toEqual([7, 30, null])
  })
})

describe('workspace pictures', () => {
  test('a centre crop takes the middle square', () => {
    expect(centreSquare(400, 300)).toEqual({ sx: 50, sy: 0, side: 300 })
    expect(centreSquare(300, 401)).toEqual({ sx: 0, sy: 50, side: 300 })
    expect(centreSquare(128, 128)).toEqual({ sx: 0, sy: 0, side: 128 })
  })

  test('the best WebP quality that fits is kept', () => {
    const tried: string[] = []
    const url = encodeUnder((type, q) => { tried.push(`${type}@${q}`); return `data:${type};base64,${'A'.repeat(Math.round(q * 1000))}` }, 700)
    expect(url?.startsWith('data:image/webp;')).toBe(true)
    expect(url!.length).toBeLessThanOrEqual(700)
    // Lowered step by step from the best quality, and no further than needed.
    expect(tried).toEqual(ICON_QUALITIES.slice(0, ICON_QUALITIES.findIndex(q => `data:image/webp;base64,`.length + Math.round(q * 1000) <= 700) + 1).map(q => `image/webp@${q}`))
  })

  test('an engine without WebP (it hands back PNG) falls back to JPEG', () => {
    const url = encodeUnder((type, q) => (type === 'image/webp' ? 'data:image/png;base64,AAAA' : `data:image/jpeg;base64,${'A'.repeat(Math.round(q * 100))}`), 100)
    expect(url?.startsWith('data:image/jpeg;')).toBe(true)
  })

  test('nothing fits: undefined', () => {
    expect(encodeUnder((type) => `data:${type};base64,${'A'.repeat(5000)}`, 100)).toBeUndefined()
  })
})

describe('agents', () => {
  test('a person with an agent device is an agent', () => {
    expect(hasAgentDevice([{ kind: 'agent' }])).toBe(true)
    expect(hasAgentDevice([{ label: 'Mac' }, { kind: 'phone' }])).toBe(false)
    expect(hasAgentDevice([])).toBe(false)
  })

  test('one-to-one chats with agents get their own section; groups stay with people', () => {
    const agent = (p: string) => p === BOB
    const { people, agents } = splitAgents([
      { id: 'a', others: [ANN] },
      { id: 'b', others: [BOB] },
      { id: 'c', others: [ANN, BOB] },
      { id: 'd', others: [] },
    ], agent)
    expect(people.map(c => c.id)).toEqual(['a', 'c', 'd'])
    expect(agents.map(c => c.id)).toEqual(['b'])
  })

  test('no agents: everyone is with people', () => {
    expect(splitAgents([{ others: [ANN] }], () => false).agents).toEqual([])
  })
})

describe('edited, deleted and pinned', () => {
  const msg = (over: Partial<Parameters<typeof messageView>[0]> = {}) => ({ id: 'm', own: true, kind: 'text', ...over })

  test('your own text can be edited and deleted', () => {
    expect(messageView(msg(), false)).toEqual({ deleted: false, edited: false, sending: false, canEdit: true, canDelete: true, canReact: true, canPin: true, canCancel: false })
  })

  test('someone else\'s: only an admin may delete it, nobody edits it', () => {
    expect(messageView(msg({ own: false }), false)).toMatchObject({ canEdit: false, canDelete: false })
    expect(messageView(msg({ own: false }), true)).toMatchObject({ canEdit: false, canDelete: true })
  })

  test('payments and failed sends can\'t be edited', () => {
    expect(messageView(msg({ kind: 'payment' }), false).canEdit).toBe(false)
    expect(messageView(msg({ failed: true }), false).canEdit).toBe(false)
  })

  test('a deleted message shows nothing else and allows nothing', () => {
    expect(messageView(msg({ deleted: true, edited: '2026-01-01T00:00:00.000Z' }), true)).toEqual({ deleted: true, edited: false, sending: false, canEdit: false, canDelete: false, canReact: false, canPin: false, canCancel: false })
  })

  test('a message still on its way: nothing can be done to it yet', () => {
    const sending = messageView(msg({ id: 'sending-abc', sending: true, request: {} }), true)
    expect(sending).toMatchObject({ sending: true, canEdit: false, canDelete: false, canReact: false, canPin: false, canCancel: false })
    // The temporary id alone says so too.
    expect(messageView(msg({ id: 'sending-abc' }), false)).toMatchObject({ sending: true, canEdit: false })
    expect(messageView(msg({ request: {} }), false).canCancel).toBe(true)
  })

  test('edited shows when it was edited', () => {
    expect(messageView(msg({ edited: '2026-01-01T00:00:00.000Z' }), false).edited).toBe(true)
  })

  test('↑ edits your last editable message', () => {
    const list = [msg({ id: '1' }), msg({ id: '2', own: false }), msg({ id: '3', deleted: true }), msg({ id: '4', kind: 'payment' })]
    expect(lastEditable(list)?.id).toBe('1')
    expect(lastEditable([msg({ own: false })])).toBeUndefined()
    // ↑ skips one still being sent, to the last one that has arrived.
    expect(lastEditable([msg({ id: '1' }), msg({ id: 'sending-x', sending: true })])?.id).toBe('1')
  })

  test('default channels tick on and off, once each', () => {
    expect(toggleDefault(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleDefault(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(toggleDefault(['a'], 'a', true)).toEqual(['a'])
    expect(toggleDefault(undefined, 'a', true)).toEqual(['a'])
  })

  test('two default channels ticked quickly both count (each change starts from the one before)', async () => {
    // A stand-in for the workspace: a change is sent, and only then saved, as updateSpace does.
    let saved: string[] = []
    const update = async (next: string[]) => { await new Promise(resolve => setTimeout(resolve, 5)); saved = next }
    const serial = oneAtATime()
    await Promise.all([
      serial(() => update(toggleDefault(saved, 'a', true))),
      serial(() => { throw new Error('one change failing') }).catch(() => undefined),
      serial(() => update(toggleDefault(saved, 'b', true))),
    ])
    expect(saved).toEqual(['a', 'b'])
  })
})

describe('reading again only what changed', () => {
  test('the same lists, one by one, are the same; two empty lists count as the same', () => {
    const a = [1]; const b = [2]
    expect(sameParts([a, b], [a, b])).toBe(true)
    expect(sameParts([a, b], [a, [2]])).toBe(false)
    expect(sameParts([[], b], [[], b])).toBe(true)
    expect(sameParts([a], [a, b])).toBe(false)
  })
})

describe('opening a link from a message', () => {
  test('shows the host, in ASCII, and only for web links', () => {
    expect(linkHost('https://bsvb.tech/x?y=1')).toBe('bsvb.tech')
    expect(linkHost('http://example.com:8080/')).toBe('example.com:8080')
    expect(linkHost('https://аpple.com/')).toBe('xn--pple-43d.com')
    expect(linkHost('javascript:alert(1)')).toBe('')
    expect(linkHost('not a link')).toBe('')
  })
})

describe('editing a message', () => {
  const nameOf = (p: string) => (p === ANN ? 'Ann Lee' : 'Bob')
  test('mentions come back as @Name, and sending again gives the same tokens', () => {
    const markdown = `hi <@${ANN}> and **you**`
    const { source, picked } = editSource({ body: 'hi @Ann Lee and you', markdown, mentions: [ANN] }, nameOf)
    expect(source).toBe('hi @Ann Lee and **you**')
    expect(picked).toEqual([{ who: ANN, name: 'Ann Lee' }])
    expect(encodeMentions(source, picked)).toBe(markdown)
  })
  test('a plain message edits as its text', () => {
    expect(editSource({ body: 'plain' }, nameOf)).toEqual({ source: 'plain', picked: [] })
  })
})

describe('chat commands in the composer', () => {
  test('"/" lists verbs, runnable ones first', () => {
    const a = commandAssist('/', 1)
    expect(a?.kind).toBe('verbs')
    if (a?.kind !== 'verbs') return
    expect(a.verbs[0].status).toBe('run')
    expect(a.verbs.findIndex(v => v.status !== 'run')).toBeGreaterThan(a.verbs.filter(v => v.status === 'run').length - 1)
    const p = commandAssist('/pa', 3)
    expect(p?.kind === 'verbs' && p.verbs.map(v => v.verb)).toEqual(['pay'])
  })

  test('nothing to suggest for chat, "//", or with the caret elsewhere', () => {
    expect(commandAssist('hello', 5)).toBeUndefined()
    expect(commandAssist('//pay', 5)).toBeUndefined()
    expect(commandAssist('/pay', 2)).toBeUndefined()
    expect(commandAssist('/subscribe ', 11)).toBeUndefined()
  })

  test('after the verb: the recipient, then the amount, then the memo', () => {
    const at = (draft: string) => commandAssist(draft, draft.length)
    expect(at('/pay ')).toMatchObject({ kind: 'args', next: '<recipient>', recipient: { from: 5, query: '' } })
    expect(at('/pay @Al')).toMatchObject({ next: '<recipient>', recipient: { from: 5, query: 'Al' } })
    expect(at('/pay @Al ')).toMatchObject({ next: '<amount>' })
    expect(at('/pay @Al 100')).toMatchObject({ next: '<amount>' })
    expect(at('/pay @Al 100 sats ')).toMatchObject({ next: '[memo]' })
    expect(at('/pay @Al $2 ')).toMatchObject({ next: '[memo]' })
    expect(at('/pay @Al 100 sats lunch')).toMatchObject({ kind: 'args' })
    expect((at('/pay @Al 100 sats lunch') as any).next).toBeUndefined()
    expect(at('/tip ')).toMatchObject({ next: '[amount]' })
    expect(at('/help ')).toMatchObject({ next: '[command]' })
    expect((at('/standing ') as any).next).toBeUndefined()
  })

  test('usage arguments', () => {
    expect(usageArgs({ verb: 'pay', usage: '/pay <recipient> <amount> [memo]', section: '5.1', status: 'run' })).toEqual(['<recipient>', '<amount>', '[memo]'])
  })
})

describe('command recipients (never a guess)', () => {
  const r = { picked: [{ name: 'Ann Lee', who: ANN }], people: [ANN, BOB], nameOf: (p: string) => (p === ANN ? 'Ann Lee' : 'Bob'), contacts: [{ recipient: `02${'d'.repeat(64)}`, name: 'Dee' }, { recipient: `02${'e'.repeat(64)}`, name: 'Sam' }, { recipient: `02${'f'.repeat(64)}`, name: 'Sam' }] }
  test('a picked mention, a pasted identifier, an exact name', () => {
    expect(resolveRecipient(`<@${ANN}>`, r)).toBe(ANN)
    expect(resolveRecipient(BOB.toUpperCase(), r)).toBe(BOB)
    expect(resolveRecipient('@bob', r)).toBe(BOB)
    expect(resolveRecipient('Dee', r)).toBe(`02${'d'.repeat(64)}`)
  })
  test('no near matches, no choosing between two', () => {
    expect(resolveRecipient('@Bo', r)).toBeUndefined()
    expect(resolveRecipient('Sam', r)).toBeUndefined()
    expect(resolveRecipient('@', r)).toBeUndefined()
    expect(resolveRecipient('nobody', r)).toBeUndefined()
  })
  // Was: the chat's people were looked at before contacts, so a member who chose the name "Mum" was
  // paid instead of your contact Mum.
  test('a name that a member and a contact both have is refused; the same person under both is fine; a pick still wins', () => {
    const MUM = `02${'a'.repeat(64)}`
    const IMPOSTOR = `03${'b'.repeat(64)}`
    const clash = { picked: [] as Array<{ name: string; who: string }>, people: [IMPOSTOR, BOB], nameOf: (p: string) => (p === IMPOSTOR ? 'Mum' : 'Bob'), contacts: [{ recipient: MUM, name: 'Mum' }, { recipient: BOB.toUpperCase(), name: 'Bob' }] }
    expect(resolveRecipient('@Mum', clash)).toBeUndefined()
    expect(resolveRecipient('mum', clash)).toBeUndefined()
    expect(resolveRecipient('Bob', clash)).toBe(BOB)
    expect(resolveRecipient('Mum', { ...clash, picked: [{ name: 'Mum', who: MUM }] })).toBe(MUM)
    expect(resolveRecipient(`<@${MUM}>`, clash)).toBe(MUM)
  })
  test('a picked name runs through the command parser as one token', () => {
    const encoded = encodeMentions('/pay @Ann Lee 100 sats lunch', r.picked)
    const input = readInput(encoded)
    expect(input.kind).toBe('command')
    if (input.kind !== 'command') return
    expect(parseCommand(input, token => resolveRecipient(token, r))).toEqual({ verb: 'pay', to: { person: ANN, typed: `<@${ANN}>` }, amount: { sats: 100 }, memo: 'lunch' })
  })
})

describe('command errors and help', () => {
  test('each error has words', () => {
    expect(errorText({ error: 'unsupported', verb: 'split', status: 'declined' })).toEqual({ key: 'msg_cmd_err_declined', values: { verb: 'split' } })
    expect(errorText({ error: 'unsupported', verb: 'poll', status: 'reserved' }).key).toBe('msg_cmd_err_reserved')
    expect(errorText({ error: 'unsupported', verb: 'zap', status: 'unknown' }).key).toBe('msg_cmd_err_unknown')
    expect(errorText({ error: 'recipient', typed: '@x' })).toEqual({ key: 'msg_cmd_err_who', values: { typed: '@x' } })
    expect(errorText({ error: 'recipient' }).key).toBe('msg_cmd_err_who_missing')
    expect(errorText({ error: 'rate', currency: 'AUD' })).toEqual({ key: 'msg_cmd_err_rate', values: { currency: 'AUD' } })
    for (const e of ['amount', 'decimals', 'bind', 'self', 'notYourRequest'] as const) expect(errorText({ error: e } as any).key).toMatch(/^msg_cmd_err_/)
  })
  test('/help lists what works here, then declined, then reserved; /help pay shows one', () => {
    const all = helpSections()
    expect(all.one).toBeUndefined()
    expect(all.run.every(v => v.status === 'run')).toBe(true)
    expect(all.declined.length + all.reserved.length + all.run.length).toBeGreaterThan(10)
    expect(helpSections('/pay').one?.verb).toBe('pay')
    expect(helpSections('nope').one).toBeUndefined()
  })
})

describe('command amounts and requests', () => {
  test('fiat rates come only from fresh rates', () => {
    const now = Date.parse('2026-06-01T12:00:00Z')
    const fiat = { GBP: { perUSD: 0.8, at: new Date(now - 60 * 60_000) }, JPY: { perUSD: 150, at: now - 3 * 24 * 60 * 60_000 } }
    const rates = ratesFrom({ satoshisPerUSD: 2000, whenUpdated: new Date(now - 60_000), fiat }, now)
    expect(rates('USD')).toBe(2000)
    expect(rates('gbp')).toBe(2500)
    expect(rates('JPY')).toBeCloseTo(13.333, 2)
    // A currency nobody fetched a rate for.
    expect(rates('AUD')).toBeUndefined()
    // Never fetched, or not a number.
    expect(ratesFrom({ satoshisPerUSD: 2000 }, now)('USD')).toBeUndefined()
    expect(ratesFrom({ satoshisPerUSD: NaN, whenUpdated: now }, now)('USD')).toBeUndefined()
  })
  test('an old rate is refused: the bitcoin rate after 15 minutes, a currency rate after a few days', () => {
    const now = Date.parse('2026-06-01T12:00:00Z')
    expect(ratesFrom({ satoshisPerUSD: 2000, whenUpdated: new Date(now - 16 * 60_000) }, now)('USD')).toBeUndefined()
    expect(ratesFrom({ satoshisPerUSD: 2000, whenUpdated: new Date(now - 14 * 60_000) }, now)('USD')).toBe(2000)
    // The wallet's built-in fallback, handed back when fetching fails.
    const stale = { EUR: { perUSD: 0.8558, at: new Date('2025-08-31') } }
    expect(ratesFrom({ satoshisPerUSD: 2000, whenUpdated: now, fiat: stale }, now)('EUR')).toBeUndefined()
    // A fresh currency rate is no use with an old bitcoin rate.
    expect(ratesFrom({ satoshisPerUSD: 2000, whenUpdated: now - 60 * 60_000, fiat: { EUR: { perUSD: 0.9, at: now } } }, now)('EUR')).toBeUndefined()
  })
  test('a fiat figure reads as money, and an unknown code never as dollars', () => {
    expect(fiatLabel({ currency: 'USD', value: 2.5 }, 'en-US')).toBe('$2.50')
    expect(fiatLabel({ currency: 'eur', value: 3 }, 'en-US')).toBe('€3.00')
    expect(fiatLabel({ currency: 'NOTACODE', value: 2.5 }, 'en-US')).toBe('NOTACODE 2.5')
  })
  test('sats read as people type them', () => {
    expect(satsLabel(1000)).toBe('1,000 sats')
    expect(satsLabel(1)).toBe('1 sat')
  })
  test('request status, and your open ones newest first', () => {
    expect(requestStatus({})).toBe('waiting')
    expect(requestStatus({ paid: { message: 'p', at: 'x' } })).toBe('paid')
    expect(requestStatus({ cancelled: 'x' })).toBe('cancelled')
    const list = openRequests([
      { id: 'a', chat: 'c', own: true, at: '2026-01-01', request: {} },
      { id: 'b', chat: 'c', own: true, at: '2026-02-01', request: {} },
      { id: 'c', chat: 'c', own: false, at: '2026-03-01', request: {} },
      { id: 'd', chat: 'c', own: true, at: '2026-03-01', request: { paid: {} } },
      { id: 'e', chat: 'c', own: true, at: '2026-03-01' },
    ])
    expect(list.map(m => m.id)).toEqual(['b', 'a'])
  })
})

describe('local responses', () => {
  test('each has its own id, and only the newest few are kept', () => {
    const a = localResponse({ kind: 'help' as const })
    const b = localResponse({ kind: 'standing' as const, at: 1 })
    expect(a.id).not.toBe(b.id)
    let list: LocalResponse[] = []
    for (let i = 0; i < 5; i++) list = pushResponse(list, localResponse({ kind: 'help' as const }))
    expect(list).toHaveLength(3)
  })
})

describe('look-alike chosen names', () => {
  test('case, accents, look-alike letters and spacing are set aside', () => {
    expect(looksAlike('Alice', 'alice')).toBe(true)
    expect(looksAlike('Alice', 'Аlice')).toBe(true) // Cyrillic А
    expect(looksAlike('Alice', 'A1ice')).toBe(true)
    expect(looksAlike('Alice', 'Alicé')).toBe(true)
    expect(looksAlike('Alice', 'A lice')).toBe(true)
    expect(looksAlike('Martin', 'Мartin')).toBe(true)
    expect(looksAlike('Bob', 'Rob')).toBe(false)
    expect(looksAlike('', '')).toBe(false)
    expect(nameSkeleton('Mo\u200bney')).toBe(nameSkeleton('Money'))
  })

  test('a chosen name like someone else\'s gets the identifier excerpt; one like nobody\'s reads as chosen', () => {
    const others = [{ person: ANN, name: 'Alice' }]
    expect(chosenLabel(BOB, 'Alice', others)).toBe(`Alice · ${BOB.slice(0, 6)}…`)
    expect(chosenLabel(BOB, 'ALICE', others)).toBe(`ALICE · ${BOB.slice(0, 6)}…`)
    // The same person using their own name isn't a clash.
    expect(chosenLabel(ANN, 'Alice', others)).toBe('Alice')
    expect(chosenLabel(BOB, 'Bobby', others)).toBe('Bobby')
  })
})

describe('payment cards', () => {
  test('your own card says plainly that you paid', () => {
    expect(paymentView({ to: ANN }, true, ME)).toEqual({ verified: true, key: 'msg_payment_you_paid' })
  })
  test('a card to you is "paid you" only once your wallet has confirmed it', () => {
    expect(paymentView({ to: ME, verified: true }, false, ME)).toEqual({ verified: true, key: 'msg_payment_paid_you' })
    expect(paymentView({ to: ME }, false, ME)).toEqual({ verified: false, key: 'msg_payment_claims_you' })
    expect(paymentView({ to: ME, verified: false }, false, ME).verified).toBe(false)
  })
  test('a card between two other people only says they say so', () => {
    expect(paymentView({ to: BOB, verified: true }, false, ME)).toEqual({ verified: false, key: 'msg_payment_claims_other' })
  })
})

describe('checking a payment card against the wallet', () => {
  const tx = (n: number) => n.toString(16).padStart(64, '0')
  const wallet = (actions: Array<{ txid: string; isOutgoing: boolean; satoshis: number; status: string }>) => ({
    calls: 0,
    async listActions ({ limit, offset }: { limit?: number; offset?: number }) {
      this.calls++
      return { totalActions: actions.length, actions: actions.slice(offset ?? 0, (offset ?? 0) + (limit ?? 10)) as any }
    },
  })
  /** The wallet's stored outputs, by txid, with who paid each (as internalizeAction keeps them). */
  const records = (outputs: Record<string, Array<{ senderIdentityKey?: string | null; satoshis?: number }>>) => ({
    asked: [] as string[],
    async outputsOf (txid: string) { this.asked.push(txid); return outputs[txid] ?? [] },
  })
  const paidByAnn = (txid: string, satoshis: number) => ({ [txid]: [{ senderIdentityKey: ANN, satoshis }] })
  test('an incoming, settled transaction from that person for at least the amount: yes', async () => {
    const w = wallet([{ txid: tx(1), isOutgoing: false, satoshis: 1000, status: 'completed' }])
    const r = records(paidByAnn(tx(1), 1000))
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN }, { records: r })).toBe(true)
    expect(await walletReceived(w as any, 'o', { txid: tx(1).toUpperCase(), sats: 500, from: ANN.toUpperCase() }, { records: r })).toBe(true)
  })
  test("someone else's payment to you: no (the card's sender didn't pay it)", async () => {
    const w = wallet([{ txid: tx(1), isOutgoing: false, satoshis: 1000, status: 'completed' }])
    const r = records(paidByAnn(tx(1), 1000))
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: BOB }, { records: r })).toBe(false)
    // Paid partly by each: only Ann's share counts for Ann.
    const split = records({ [tx(1)]: [{ senderIdentityKey: ANN, satoshis: 400 }, { senderIdentityKey: BOB, satoshis: 600 }] })
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN }, { records: split })).toBe(false)
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 400, from: ANN }, { records: split })).toBe(true)
  })
  test('a payer the wallet never recorded: no, rather than a guess', async () => {
    const w = wallet([{ txid: tx(1), isOutgoing: false, satoshis: 1000, status: 'completed' }])
    // A basket insertion, or a payment taken in with no sender: nothing says who paid.
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN }, { records: records({ [tx(1)]: [{ senderIdentityKey: null, satoshis: 1000 }] }) })).toBe(false)
    // A payment to a legacy address: its "sender" is the placeholder key anyone can hold.
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: PLACEHOLDER_SENDER }, { records: records({ [tx(1)]: [{ senderIdentityKey: PLACEHOLDER_SENDER, satoshis: 1000 }] }) })).toBe(false)
    // No payer given, or no records to read.
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000 }, { records: records(paidByAnn(tx(1), 1000)) })).toBe(false)
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN })).toBe(false)
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: 'Ann' }, { records: records(paidByAnn(tx(1), 1000)) })).toBe(false)
  })
  test('too little, outgoing, failed, unknown or malformed: no', async () => {
    const w = wallet([
      { txid: tx(1), isOutgoing: false, satoshis: 999, status: 'completed' },
      { txid: tx(2), isOutgoing: true, satoshis: -1000, status: 'completed' },
      { txid: tx(3), isOutgoing: false, satoshis: 1000, status: 'failed' },
    ])
    const r = records({ ...paidByAnn(tx(1), 999), ...paidByAnn(tx(2), 1000), ...paidByAnn(tx(3), 1000), ...paidByAnn(tx(9), 1000) })
    const ask = (txid: string, sats: number) => walletReceived(w as any, 'o', { txid, sats, from: ANN }, { records: r })
    expect(await ask(tx(1), 1000)).toBe(false)
    expect(await ask(tx(2), 1)).toBe(false)
    expect(await ask(tx(3), 1)).toBe(false)
    expect(await ask(tx(9), 1)).toBe(false)
    expect(await ask('nope', 1)).toBe(false)
    expect(await walletReceived(undefined, 'o', { txid: tx(1), sats: 1, from: ANN }, { records: r })).toBe(false)
  })
  test('finds a recent one among many, newest pages first, and stops there', async () => {
    const actions = Array.from({ length: 1000 }, (_, i) => ({ txid: tx(i + 10), isOutgoing: true, satoshis: -1, status: 'completed' }))
    actions[990] = { txid: tx(5), isOutgoing: false, satoshis: 50, status: 'unproven' }
    const w = wallet(actions)
    expect(await walletReceived(w as any, 'o', { txid: tx(5), sats: 50, from: ANN }, { page: 100, records: records(paidByAnn(tx(5), 50)) })).toBe(true)
    // The count, the last action (no times, so the end is read first: the toolbox lists oldest first), one page.
    expect(w.calls).toBe(3)
  })
  test('older than the recent window: not found (it stays unconfirmed)', async () => {
    const actions = Array.from({ length: 1000 }, (_, i) => ({ txid: tx(i + 10), isOutgoing: true, satoshis: -1, status: 'completed', created_at: 1_000_000 + i }))
    actions[10] = { txid: tx(5), isOutgoing: false, satoshis: 50, status: 'completed', created_at: 1_000_010 }
    expect(await walletReceived(wallet(actions) as any, 'o', { txid: tx(5), sats: 50, from: ANN }, { recent: 500, records: records(paidByAnn(tx(5), 50)) })).toBe(false)
  })
  // Was: actions were assumed to be listed oldest first, so a wallet listing newest first had its
  // oldest 500 read and a payment that just arrived was never found.
  test('a wallet that lists newest first: its recent payment is found, and its old ones are outside the window', async () => {
    const actions = Array.from({ length: 1000 }, (_, i) => ({ txid: tx(i + 10), isOutgoing: true, satoshis: -1, status: 'completed', created_at: new Date(2_000_000_000_000 - i * 1000).toISOString() }))
    actions[3] = { ...actions[3], txid: tx(5), isOutgoing: false, satoshis: 50 }
    actions[900] = { ...actions[900], txid: tx(6), isOutgoing: false, satoshis: 50 }
    const w = wallet(actions)
    const r = records({ ...paidByAnn(tx(5), 50), ...paidByAnn(tx(6), 50) })
    expect(await walletReceived(w as any, 'o', { txid: tx(5), sats: 50, from: ANN }, { recent: 500, page: 100, records: r })).toBe(true)
    expect(w.calls).toBe(3)
    expect(await walletReceived(wallet(actions) as any, 'o', { txid: tx(6), sats: 50, from: ANN }, { recent: 500, records: r })).toBe(false)
    // No times at all: both ends are read, so it's found whichever way the wallet lists.
    const timeless = actions.map(({ created_at: _c, ...a }) => a)
    expect(await walletReceived(wallet(timeless) as any, 'o', { txid: tx(5), sats: 50, from: ANN }, { recent: 500, records: r })).toBe(true)
  })
  test('a wallet that doesn\'t answer in time: no', async () => {
    const slow = { listActions: () => new Promise(() => {}) }
    expect(await walletReceived(slow as any, 'o', { txid: tx(1), sats: 1, from: ANN }, { timeoutMs: 20, records: records(paidByAnn(tx(1), 1)) })).toBe(false)
  })
  // Was: an older payment from the person asked (made for something else) settled a newer request.
  test('paying a request (`after`): only outputs taken in after the request count, with some leeway for clocks', async () => {
    const w = wallet([{ txid: tx(1), isOutgoing: false, satoshis: 1000, status: 'completed' }])
    const asked = '2026-12-15T10:00:00.000Z'
    const at = (iso: string | Date | null | undefined) => ({ outputsOf: async () => [{ senderIdentityKey: ANN, satoshis: 1000, created_at: iso }] })
    const ask = (records: ReturnType<typeof at>, after = asked) => walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN, after }, { records })
    expect(await ask(at('2026-12-14T10:00:00.000Z'))).toBe(false)
    expect(await ask(at('2026-12-15T09:40:00.000Z'))).toBe(false)
    // A few minutes before (the wallet's clock behind the one that stamped the request), or after: yes.
    expect(await ask(at('2026-12-15T09:55:00.000Z'))).toBe(true)
    expect(await ask(at(new Date('2026-12-15T10:05:00.000Z')))).toBe(true)
    // No time recorded, or a request time that isn't one: no.
    expect(await ask(at(null))).toBe(false)
    expect(await ask(at(undefined))).toBe(false)
    expect(await ask(at('2026-12-15T10:05:00.000Z'), 'soon')).toBe(false)
    // Control: without `after`, the older payment still confirms a plain card.
    expect(await walletReceived(w as any, 'o', { txid: tx(1), sats: 1000, from: ANN }, { records: at('2026-12-14T10:00:00.000Z') })).toBe(true)
  })
})

describe('in common (sharedSpaces)', () => {
  const me = 'me', bob = 'bob', eve = 'eve'
  const x = (kind: 'workspace' | 'channel', name: string, more: object = {}) => ({ kind, name, admins: [me], rev: 1, by: me, at: '', ...more })
  const chats = [
    { id: 'w2', state: 'active', persons: [me, bob], x: x('workspace', 'Zeta') },
    { id: 'w1', state: 'active', persons: [me, bob, eve], x: x('workspace', 'Agent Lab', { icon: undefined }) },
    { id: 'c1', state: 'active', persons: [me, bob], x: x('channel', 'test', { ws: 'w1' }) },
    { id: 'c2', state: 'active', persons: [me, bob], x: x('channel', 'general', { ws: 'w1' }) },
    { id: 'c3', state: 'active', persons: [me, bob], x: x('channel', 'secret', { ws: 'w1', private: true }) },
    { id: 'c4', state: 'active', persons: [me, bob], x: x('channel', 'old', { ws: 'w1', archived: true }) },
    { id: 'c5', state: 'active', persons: [me, eve], x: x('channel', 'random', { ws: 'w1' }) },
    // Left, or a request: not yours, so not shown.
    { id: 'w3', state: 'left', persons: [me, bob], x: x('workspace', 'Gone') },
    { id: 'w4', state: 'request', persons: [me, bob], x: x('workspace', 'Asked') },
    { id: 'd1', state: 'active', persons: [me, bob] },
  ]
  test('lists the workspaces you are both in, with the channels in them you are both in, by name', () => {
    expect(sharedSpaces(chats, bob, me)).toEqual([
      { ws: { id: 'w1', name: 'Agent Lab' }, channels: [{ id: 'c2', name: 'general', private: false }, { id: 'c3', name: 'secret', private: true }, { id: 'c1', name: 'test', private: false }] },
      { ws: { id: 'w2', name: 'Zeta' }, channels: [] },
    ])
    expect(sharedSpaces(chats, eve, me).map(s => [s.ws.name, s.channels.map(c => c.name)])).toEqual([['Agent Lab', ['random']]])
  })
  test('says nothing about yourself or someone you share nothing with', () => {
    expect(sharedSpaces(chats, me, me)).toEqual([])
    expect(sharedSpaces(chats, 'carol', me)).toEqual([])
  })
})

// ── Payments made from a chat, and their cards ──────────────────────────────

describe('a chat payment gets its card whenever it is delivered', () => {
  const CHAT = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const KEY = outboxStorageKey(ANN, 'main')
  const txOf = (n: number) => n.toString(16).padStart(64, '0')
  const row = (n: number, extra: Partial<OutgoingPayment> = {}): OutgoingPayment => ({ txid: txOf(n), recipient: BOB, amount: 1000, createdAt: 0, delivered: false, token: { transaction: [1], amount: 1000, outputIndex: 0, customInstructions: { derivationPrefix: 'a', derivationSuffix: 'b' } }, ...extra })
  let local: Map<string, string>
  beforeEach(() => {
    local = new Map()
    vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v) }, removeItem: (k: string) => { local.delete(k) } })
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('CustomEvent', class extends Event { detail: unknown; constructor (type: string, init?: { detail?: unknown }) { super(type); this.detail = init?.detail } })
    abandonPayInChat()
  })
  afterEach(() => { vi.unstubAllGlobals() })
  const random = (n: number) => new Uint8Array(n).fill(7)
  const deps = (sent: Array<{ chat: string; card: any; body: string }>, opts: { fail?: boolean; state?: string } = {}) => ({
    rows: readOutbox(KEY),
    chatState: () => opts.state ?? 'active',
    send: async (chat: string, card: any, body: string) => { if (opts.fail) throw new Error('This chat is still being set up'); sent.push({ chat, card, body }) },
    bodyOf: (r: OutgoingPayment) => cardBody(r, 'Paid 1,000 sats'),
    markCarded: (txid: string) => { markOutboxCarded(KEY, txid) },
    failed: vi.fn(),
    posting: new Set<string>(),
  })

  test('only the Pay screen the chat armed, to that person, in time, takes the chat; once', () => {
    const ctx = payInChat(CHAT, BOB, { verb: 'pay', for: 'req1', memo: 'lunch', label: '@Bob' }, random, 1000)
    expect(takeChatPayment('other', BOB, 1000)).toBeUndefined()
    expect(takeChatPayment(ctx, ANN, 1000)).toBeUndefined()
    expect(takeChatPayment(ctx, BOB, 1000 + 31 * 60_000)).toBeUndefined()
    expect(takeChatPayment(ctx, BOB.toUpperCase(), 2000)).toEqual({ chat: CHAT, ctx, verb: 'pay', label: '@Bob', for: 'req1', memo: 'lunch' })
    expect(takeChatPayment(ctx, BOB, 2000)).toBeUndefined()
    const left = payInChat(CHAT, BOB, undefined, random, 1000)
    abandonPayInChat()
    expect(takeChatPayment(left, BOB, 1000)).toBeUndefined()
  })

  // Was: the card was posted only right after the first send; a payment saved and delivered later
  // (Saved payments, message box or direct) never got one, so a paid request still showed Pay.
  test('saved now and delivered later: no card until it is delivered, then exactly one', async () => {
    const ctx = payInChat(CHAT, BOB, { verb: 'pay', for: 'req1', memo: 'lunch', label: '@Bob' }, random)
    addToOutbox(KEY, row(1, { chat: takeChatPayment(ctx, BOB) }))
    addToOutbox(KEY, row(2))
    const sent: Array<{ chat: string; card: any; body: string }> = []
    expect(await postChatCards(deps(sent))).toBe(0)
    markOutboxDelivered(KEY, txOf(2))
    expect(await postChatCards(deps(sent))).toBe(0)
    markOutboxDelivered(KEY, txOf(1))
    expect(await postChatCards(deps(sent))).toBe(1)
    expect(sent).toEqual([{ chat: CHAT, card: { sats: 1000, txid: txOf(1), to: BOB, verb: 'pay', for: 'req1', memo: 'lunch' }, body: '/pay @Bob 1,000 sats lunch' }])
    expect(readOutbox(KEY)!.find(r => r.txid === txOf(1))!.chat!.carded).toBe(true)
    expect(await postChatCards(deps(sent))).toBe(0)
    expect(sent.length).toBe(1)
  })

  test('a card that can\'t go stays due and is said; a left chat is given up; two runs at once post it once', async () => {
    const ctx = payInChat(CHAT, BOB, undefined, random)
    addToOutbox(KEY, row(1, { delivered: true, chat: takeChatPayment(ctx, BOB) }))
    const sent: Array<{ chat: string; card: any; body: string }> = []
    const failing = deps(sent, { fail: true })
    expect(await postChatCards(failing)).toBe(0)
    expect(failing.failed).toHaveBeenCalledTimes(1)
    expect(cardsDue(readOutbox(KEY)).map(r => r.txid)).toEqual([txOf(1)])
    const shared = new Set<string>()
    const [a, b] = await Promise.all([postChatCards({ ...deps(sent), posting: shared }), postChatCards({ ...deps(sent), posting: shared })])
    expect(a + b).toBe(1)
    expect(sent.map(x => x.body)).toEqual(['Paid 1,000 sats'])
    // A chat that was left: nowhere to post, so it's not tried again.
    const again = payInChat(CHAT, BOB, undefined, random)
    addToOutbox(KEY, row(3, { delivered: true, chat: takeChatPayment(again, BOB) }))
    expect(await postChatCards(deps(sent, { state: 'left' }))).toBe(0)
    expect(cardsDue(readOutbox(KEY))).toEqual([])
    // A row whose chat isn't a chat id is never a chat payment.
    addToOutbox(KEY, row(4, { delivered: true, chat: { chat: 'not-a-chat', ctx: 'x' } }))
    expect(cardsDue(readOutbox(KEY))).toEqual([])
  })

  // Was: Pay on a request opened the Pay screen again while the first payment was still saved, not delivered.
  test('a saved payment not delivered yet, to that person, for at least the amount, means not again', () => {
    const rows = [row(1, { amount: 500 }), row(2, { amount: 1000, delivered: true }), row(3, { amount: 1000, recipient: ANN })]
    expect(undeliveredTo(rows, BOB, 1000)).toBeUndefined()
    expect(undeliveredTo([...rows, row(4, { amount: 1200 })], BOB.toUpperCase(), 1000)?.txid).toBe(txOf(4))
    expect(undeliveredTo(null, BOB, 1)).toBeUndefined()
  })
})

describe('confirming a /request typed in a currency', () => {
  // Was: the satoshis worked out when the sheet opened were sent, however long it stayed open.
  test('the same amount is sent; a moved rate shows the new amount first; no rate refuses', () => {
    expect(recheckRequest(4000, 4000)).toEqual({ kind: 'send' })
    expect(recheckRequest(4000, 4100)).toEqual({ kind: 'changed', sats: 4100 })
    expect(recheckRequest(4000, { error: 'rate', currency: 'AUD' })).toEqual({ kind: 'refuse', error: { error: 'rate', currency: 'AUD' } })
  })
})

// No DOM test environment here: a structural check of the hook (ChatCommands.tsx).
describe('a /request stays in the chat it was typed in', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/lib/pages/Dashboard/Messages/ChatCommands.tsx'), 'utf8')
  test('another chat opened during the rate lookup gets no sheet', () => {
    // The check sits after the rate lookup and before the sheet is shown.
    expect(source).toMatch(/const sats = await toSats\(cmd\.amount\)\s+(?:\/\/[^\n]*\n\s+)*if \(openChat\.current !== chat\.id\) return false/)
    expect(source).toMatch(/setAsking\(\{ chat: chat\.id, to, sats/)
  })
  test('confirming posts to the chat it was typed in, and only while it is open', () => {
    expect(source).toMatch(/if \(!send \|\| !a \|\| a\.chat !== chat\.id\) \{ done\?\.\(false\); return \}/)
    expect(source).toMatch(/messenger\.sendRequest\(a\.chat, /)
    expect(source).not.toMatch(/messenger\.sendRequest\(chat\.id, /)
  })
})
