/**
 * Question cards in Messages (src/lib/pages/Dashboard/Messages/askModel.ts): when a message is
 * drawn as a card, the lines it shows, its state ("Answer sent", decided, expired), the buttons per
 * kind (the app's own labels, never the sender's), and the reactions each answer sends.
 */
import { describe, expect, test } from 'vitest'
import { askButtons, askReactions, askText, askView, myReactionAnswer, showsAsk, untilParts, type AskMessageLike } from '../src/lib/pages/Dashboard/Messages/askModel'
import type { AskCard } from '../src/lib/services/messaging/messenger'

const ME = `02${'a'.repeat(64)}`
const AGENT = `03${'b'.repeat(64)}`
const NOW = Date.parse('2026-12-15T00:00:00.000Z')
const IN_3_DAYS = new Date(NOW + 72 * 3_600_000).toISOString()

const ask = (over: Partial<AskCard> = {}): AskCard => ({ kind: 'pairing', choices: ['once', 'deny'], expires: IN_3_DAYS, lines: 2, ref: 'du3h9k', ...over })
const msg = (over: Partial<AskMessageLike> = {}): AskMessageLike => ({
  own: false,
  body: 'Ann wants to talk to Bot.\nIdentifier: 02abc\nReact ✅ to allow them or ❌ to turn them away, or reply in the thread under this. It expires in 72 hours.\nRef du3h9k',
  ask: ask(),
  ...over,
})
const dm = { kind: 'dm', others: [AGENT] }

describe('when a card is drawn', () => {
  test('an agent\'s question in your one-to-one DM', () => {
    expect(showsAsk(msg(), dm, true)).toBe(true)
  })
  test('plain text otherwise: no card, your own, deleted, not an agent', () => {
    expect(showsAsk(msg({ ask: undefined }), dm, true)).toBe(false)
    expect(showsAsk(msg({ own: true }), dm, true)).toBe(false)
    expect(showsAsk(msg({ deleted: true }), dm, true)).toBe(false)
    expect(showsAsk(msg(), dm, false)).toBe(false)
  })
  test('plain text in a group, a channel or a workspace', () => {
    expect(showsAsk(msg(), { kind: 'dm', others: [AGENT, `02${'c'.repeat(64)}`] }, true)).toBe(false)
    expect(showsAsk(msg(), { kind: 'channel', others: [AGENT] }, true)).toBe(false)
    expect(showsAsk(msg(), { kind: 'workspace', others: [AGENT] }, true)).toBe(false)
  })
})

describe('the text it shows', () => {
  test('the first `lines` lines of the formatted text, else the plain text', () => {
    expect(askText(msg())).toBe('Ann wants to talk to Bot.\nIdentifier: 02abc')
    const markdown = 'Bot wants to run this command:\n```\nrm -rf build\n```\nWhy it asks: cleaning up\nReact ✅ to allow it once or ❌ to deny.\nRef k3f9qz'
    expect(askText(msg({ markdown, ask: ask({ kind: 'exec', lines: 5 }) }))).toBe('Bot wants to run this command:\n```\nrm -rf build\n```\nWhy it asks: cleaning up')
  })
  test('more lines than the text has: all of it', () => {
    expect(askText(msg({ body: 'One line', ask: ask({ lines: 10 }) }))).toBe('One line')
  })
})

describe('buttons per kind', () => {
  const labels = (kind: AskCard['kind'], choices: AskCard['choices']) => askButtons(kind, choices).map(b => [b.choice, b.label, b.primary, b.confirm])
  test('pairing: Allow (main) and Turn away', () => {
    expect(labels('pairing', ['once', 'deny'])).toEqual([['once', 'msg_ask_pairing_once', true, false], ['deny', 'msg_ask_pairing_deny', false, false]])
  })
  test('payment: Let it pay (main) and Don\'t pay', () => {
    expect(labels('payment', ['once', 'deny'])).toEqual([['once', 'msg_ask_payment_once', true, false], ['deny', 'msg_ask_payment_deny', false, false]])
  })
  test('policy: Raise limits and Keep limits, neither the main one', () => {
    expect(labels('policy', ['once', 'deny'])).toEqual([['once', 'msg_ask_policy_once', false, false], ['deny', 'msg_ask_policy_deny', false, false]])
  })
  test('exec: Allow once, Always allow (asks first) only when offered, Deny', () => {
    expect(labels('exec', ['once', 'always', 'deny'])).toEqual([['once', 'msg_ask_exec_once', false, false], ['always', 'msg_ask_exec_always', false, true], ['deny', 'msg_ask_exec_deny', false, false]])
    expect(labels('exec', ['once', 'deny']).map(b => b[0])).toEqual(['once', 'deny'])
  })
  test('"always" only means something for commands', () => {
    expect(labels('payment', ['once', 'always', 'deny']).map(b => b[0])).toEqual(['once', 'deny'])
  })
  test('the order is the app\'s, whatever order the sender lists them in', () => {
    expect(labels('exec', ['deny', 'always', 'once']).map(b => b[0])).toEqual(['once', 'always', 'deny'])
  })
})

describe('the card\'s state', () => {
  test('waiting: the buttons and when it expires', () => {
    const view = askView(msg(), ME, NOW)!
    expect(view.status).toBe('pending')
    expect(view.buttons.map(b => b.choice)).toEqual(['once', 'deny'])
    expect(view.denyOnly).toBe(false)
    expect(view.expiresAt).toBe(Date.parse(IN_3_DAYS))
  })
  test('no question: nothing', () => {
    expect(askView(msg({ ask: undefined }), ME, NOW)).toBeUndefined()
  })
  test('deny only: one button and why', () => {
    const view = askView(msg({ ask: ask({ kind: 'exec', choices: ['deny'] }) }), ME, NOW)!
    expect(view.buttons.map(b => b.choice)).toEqual(['deny'])
    expect(view.denyOnly).toBe(true)
  })
  test('decided by the agent: the state, no buttons', () => {
    const at = '2026-12-15T00:01:00.000Z'
    const status = (answered: AskCard['answered']) => askView(msg({ ask: ask({ answered }) }), ME, NOW)!
    expect(status({ state: 'approved', choice: 'once', at }).status).toBe('approved')
    expect(status({ state: 'approved', choice: 'always', at }).status).toBe('approved_always')
    expect(status({ state: 'denied', choice: 'deny', at }).status).toBe('denied')
    expect(status({ state: 'expired', at }).status).toBe('expired')
    expect(status({ state: 'withdrawn', at }).status).toBe('withdrawn')
    expect(status({ state: 'approved', at }).buttons).toEqual([])
    expect(status({ state: 'approved', at }).canChange).toBe(false)
  })
  test('decided wins over anything pressed here, or the time', () => {
    const view = askView(msg({ ask: ask({ answered: { state: 'denied', at: IN_3_DAYS } }) }), ME, NOW + 100 * 3_600_000, { sent: 'once', changing: true })!
    expect(view.status).toBe('denied')
  })
  test('past its time and not decided: expired, no buttons', () => {
    expect(askView(msg(), ME, Date.parse(IN_3_DAYS))!.status).toBe('expired')
    expect(askView(msg(), ME, Date.parse(IN_3_DAYS) + 1, { sent: 'once' })!.buttons).toEqual([])
    expect(askView(msg(), ME, Date.parse(IN_3_DAYS) - 1)!.status).toBe('pending')
  })
  test('you reacted ✅ or ❌ (or another yes or no): answer sent, and it can be changed', () => {
    for (const emoji of ['✅', '❌', '☑️', '✔️', '✖️', '🚫']) {
      const view = askView(msg({ reactions: { [emoji]: [ME] } }), ME, NOW)!
      expect(view.status, emoji).toBe('sent')
      expect(view.buttons).toEqual([])
      expect(view.canChange).toBe(true)
    }
  })
  test('someone else\'s reaction, or another emoji of yours: still waiting', () => {
    expect(askView(msg({ reactions: { '✅': [AGENT] } }), ME, NOW)!.status).toBe('pending')
    expect(askView(msg({ reactions: { '👍': [ME] } }), ME, NOW)!.status).toBe('pending')
  })
  test('both a yes and a no of yours: the agent reads neither, so it\'s still waiting', () => {
    expect(askView(msg({ reactions: { '✅': [ME], '❌': [ME] } }), ME, NOW)!.status).toBe('pending')
  })
  test('a button pressed just now: answer sent before the reaction shows', () => {
    expect(askView(msg(), ME, NOW, { sent: 'always' })!.status).toBe('sent')
  })
  test('Change answer: the buttons again while it\'s waiting', () => {
    const view = askView(msg({ reactions: { '✅': [ME] } }), ME, NOW, { changing: true })!
    expect(view.status).toBe('pending')
    expect(view.buttons.map(b => b.choice)).toEqual(['once', 'deny'])
  })
})

describe('your reaction answer', () => {
  test('yes, no, or neither', () => {
    expect(myReactionAnswer(undefined, ME)).toBeUndefined()
    expect(myReactionAnswer({ '✔': [ME] }, ME)).toBe('once')
    expect(myReactionAnswer({ '✖': [AGENT, ME] }, ME)).toBe('deny')
    expect(myReactionAnswer({ '✅': [ME] }, '')).toBeUndefined()
  })
})

describe('what each answer sends', () => {
  test('allow: ✅', () => {
    expect(askReactions(undefined, ME, 'once')).toEqual(['✅'])
  })
  test('allow after a no: the no comes off first, then ✅', () => {
    expect(askReactions({ '❌': [ME], '🚫': [ME, AGENT] }, ME, 'once')).toEqual(['❌', '🚫', '✅'])
  })
  test('allow when a yes is already yours: nothing more', () => {
    expect(askReactions({ '✅': [ME] }, ME, 'once')).toEqual([])
    expect(askReactions({ '☑️': [ME] }, ME, 'once')).toEqual([])
  })
  test('deny: ❌, after taking off a yes', () => {
    expect(askReactions(undefined, ME, 'deny')).toEqual(['❌'])
    expect(askReactions({ '✅': [ME] }, ME, 'deny')).toEqual(['✅', '❌'])
    expect(askReactions({ '❌': [ME] }, ME, 'deny')).toEqual([])
  })
  test('always: only clears a no (the thread reply says the rest)', () => {
    expect(askReactions(undefined, ME, 'always')).toEqual([])
    expect(askReactions({ '❌': [ME], '✅': [ME] }, ME, 'always')).toEqual(['❌'])
  })
  test('other people\'s reactions are left alone', () => {
    expect(askReactions({ '❌': [AGENT] }, ME, 'once')).toEqual(['✅'])
  })
})

describe('"Expires in …"', () => {
  test('the time left, forwards', () => {
    expect(untilParts(Date.parse(IN_3_DAYS), NOW)).toEqual({ value: 3, unit: 'day' })
    expect(untilParts(NOW + 5 * 3_600_000 + 59 * 60_000, NOW)).toEqual({ value: 5, unit: 'hour' })
    expect(untilParts(NOW + 30_000, NOW)).toEqual({ value: 0, unit: 'second' })
  })
})
