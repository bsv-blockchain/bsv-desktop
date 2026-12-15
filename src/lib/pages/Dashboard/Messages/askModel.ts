/**
 * Question cards (an agent asking its owner, `ChatMessage.ask`): when the card is drawn, what it
 * says, which buttons it has and what each button sends. Pure, so it's tested on its own
 * (test/askCard.test.ts); AskCard.tsx draws it.
 *
 * The buttons send what a person would, so the agent reads them as it always has: ✅ or ❌ as a
 * reaction on the question (☑️ ✔️ and ✖️ 🚫 count too), or "always" as a reply in the thread under
 * it. The agent takes a reaction only when the owner's reactions say one thing, so answering
 * takes the other side's reactions away first. Button labels are the app's own, per kind, never
 * the sender's.
 */
import type { AskCard, AskChoice, AskKind } from '../../../services/messaging/messenger'
import { agoParts } from './messagesModel'

/** Reactions the agent reads as yes and as no (cli/agent/approvals.ts). */
export const ASK_YES = ['✅', '☑️', '✔️', '✔'] as const
export const ASK_NO = ['❌', '✖️', '✖', '🚫'] as const
const YES_EMOJI = '✅'
const NO_EMOJI = '❌'

export interface AskMessageLike {
  ask?: AskCard
  own: boolean
  deleted?: boolean
  body: string
  markdown?: string
  reactions?: Record<string, string[]>
}

/**
 * Whether a message is drawn as a question card: it carries one, isn't yours or deleted, the chat
 * is a one-to-one DM (not a channel, workspace or group) and the sender is an agent. Anything else
 * shows as its plain text, which already says how to answer.
 */
export function showsAsk (m: AskMessageLike, chat: { kind: string; others: readonly string[] }, agent: boolean): boolean {
  return !!m.ask && !m.own && !m.deleted && agent && chat.kind === 'dm' && chat.others.length === 1
}

/** The part of the text the card shows: its first `ask.lines` lines (the rest are the answer instructions and the ref). */
export function askText (m: AskMessageLike): string {
  const source = m.markdown ?? m.body
  return m.ask ? source.split('\n').slice(0, m.ask.lines).join('\n') : source
}

/** What you've answered by reaction: yes or no, or nothing when it's neither or both (the agent reads neither then). */
export function myReactionAnswer (reactions: Record<string, string[]> | undefined, me: string): 'once' | 'deny' | undefined {
  if (!reactions || !me) return undefined
  const has = (list: readonly string[]) => list.some(e => reactions[e]?.includes(me))
  const yes = has(ASK_YES)
  const no = has(ASK_NO)
  return yes && !no ? 'once' : no && !yes ? 'deny' : undefined
}

export type AskLabelKey =
  | 'msg_ask_pairing_once' | 'msg_ask_pairing_deny'
  | 'msg_ask_payment_once' | 'msg_ask_payment_deny'
  | 'msg_ask_policy_once' | 'msg_ask_policy_deny'
  | 'msg_ask_exec_once' | 'msg_ask_exec_always' | 'msg_ask_exec_deny'

export interface AskButton {
  choice: AskChoice
  label: AskLabelKey
  /** drawn as the main action */
  primary: boolean
  /** asks first ("Allow commands like this from now on?") */
  confirm: boolean
}

export type AskStatus =
  /** waiting for your answer: the buttons show */
  | 'pending'
  /** you've answered (a reaction, or a button just now); waiting for the agent to say it's decided */
  | 'sent'
  | 'approved' | 'approved_always' | 'denied' | 'expired' | 'withdrawn'

export interface AskView {
  status: AskStatus
  /** empty unless `pending` */
  buttons: AskButton[]
  /** only "deny" may be answered (a command too long to show): says why */
  denyOnly: boolean
  /** answered but not decided yet: "Change answer" can show the buttons again */
  canChange: boolean
  /** when nothing waits any more (ms) */
  expiresAt: number
}

/** The buttons a kind offers, in order, for the choices the question allows. */
export function askButtons (kind: AskKind, choices: readonly AskChoice[]): AskButton[] {
  const label = (choice: AskChoice): AskLabelKey | undefined => {
    if (kind === 'exec') return choice === 'once' ? 'msg_ask_exec_once' : choice === 'always' ? 'msg_ask_exec_always' : 'msg_ask_exec_deny'
    // "Always" only means something for commands.
    if (choice === 'always') return undefined
    return `msg_ask_${kind}_${choice}` as AskLabelKey
  }
  const primary = (choice: AskChoice) => choice === 'once' && (kind === 'pairing' || kind === 'payment')
  return (['once', 'always', 'deny'] as const)
    .filter(choice => choices.includes(choice))
    .flatMap(choice => {
      const key = label(choice)
      return key ? [{ choice, label: key, primary: primary(choice), confirm: choice === 'always' }] : []
    })
}

/**
 * The card's state and buttons. `sent`: a button pressed just now (before its reaction shows);
 * `changing`: "Change answer" was chosen, so the buttons show again while it's still waiting.
 */
export function askView (m: AskMessageLike, me: string, nowMs: number, local: { sent?: AskChoice; changing?: boolean } = {}): AskView | undefined {
  const ask = m.ask
  if (!ask) return undefined
  const expiresAt = Date.parse(ask.expires)
  const settled = (status: AskStatus): AskView => ({ status, buttons: [], denyOnly: false, canChange: false, expiresAt })
  if (ask.answered) {
    const a = ask.answered
    return settled(a.state === 'approved' ? (a.choice === 'always' ? 'approved_always' : 'approved') : a.state)
  }
  if (!(nowMs < expiresAt)) return settled('expired')
  const buttons = askButtons(ask.kind, ask.choices)
  const denyOnly = buttons.length === 1 && buttons[0].choice === 'deny'
  const answered = !!local.sent || !!myReactionAnswer(m.reactions, me)
  if (answered && !local.changing) return { status: 'sent', buttons: [], denyOnly, canChange: true, expiresAt }
  return { status: 'pending', buttons, denyOnly, canChange: false, expiresAt }
}

/**
 * The reactions to add or take away (each one toggles) for an answer: the other side's first,
 * then ✅ or ❌ unless one of that side is already yours. "always" only clears a no; its thread
 * reply is sent after.
 */
export function askReactions (reactions: Record<string, string[]> | undefined, me: string, choice: AskChoice): string[] {
  const mine = (e: string) => !!reactions?.[e]?.includes(me)
  const yes = ASK_YES.filter(mine)
  const no = ASK_NO.filter(mine)
  if (choice === 'deny') return [...yes, ...(no.length ? [] : [NO_EMOJI])]
  if (choice === 'always') return [...no]
  return [...no, ...(yes.length ? [] : [YES_EMOJI])]
}

/** "Expires in 3 days": the time left, in `agoParts` pieces turned forwards (value 0 or more). */
export function untilParts (expiresAt: number, nowMs: number): { value: number; unit: Intl.RelativeTimeFormatUnit } {
  const { value, unit } = agoParts(new Date(nowMs).toISOString(), expiresAt)
  return { value: Math.abs(value), unit }
}
