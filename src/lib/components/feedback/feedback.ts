import { Mnemonic } from '@bsv/sdk'

// Shared by the two wallets. Only the invitation flag is persisted, never a draft,
// wallet identifier, transaction, captured image or rating.
export type Task = 'payment' | 'request'
export type Source = Task | 'settings' | 'screenshot'
export const reactions = ['bad', 'good', 'great'] as const
export type Reaction = (typeof reactions)[number]
export const promptKey = 'feedback.invitation.v1'
export const quietMs = 4500
export const recentMs = 120000
interface Storage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
}

export function createInvitation(storage: Storage) {
  let pending: { task: Task; at: number } | null = null
  let retired = false
  let serial = Promise.resolve()
  const listeners = new Set<() => void>()
  const publish = () => listeners.forEach(fn => fn())
  const enqueue = (op: () => Promise<void>) => {
    serial = serial.then(op).catch(() => {
      retired = true
      pending = null
      publish()
    })
    return serial
  }
  const retire = () => {
    if (retired) return serial
    retired = true
    pending = null
    publish()
    return enqueue(async () => {
      await storage.setItem(promptKey, 'done')
    })
  }
  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    snapshot: () => pending,
    completed(task: Task, at = Date.now()) {
      if (retired) return Promise.resolve()
      return enqueue(async () => {
        const previous = await storage.getItem(promptKey)
        if (retired) return
        if (previous === null) await storage.setItem(promptKey, 'used')
        else if (previous === 'used') {
          pending = { task, at }
          publish()
        } else retired = true
      })
    },
    expire(expected: NonNullable<typeof pending>) {
      if (pending !== expected) return
      pending = null
      publish()
    },
    // Reserve the one invitation before drawing it. Leaving the screen or
    // killing the app counts as a dismissal too. Fail quiet if storage fails.
    async claim(expected: NonNullable<typeof pending>, now = Date.now()) {
      if (retired || pending !== expected || now - expected.at > recentMs || now < expected.at) return false
      retired = true
      let stored = false
      await enqueue(async () => {
        await storage.setItem(promptKey, 'done')
        stored = true
      })
      pending = null
      publish()
      return stored
    },
    retire
  }
}

const reactionText = { bad: 'Needs improvement', good: 'Good', great: 'Great' }
const topic = {
  payment: 'Sending a payment',
  request: 'Requesting a payment',
  settings: 'General feedback',
  screenshot: 'Screenshot feedback'
}
export type Target = 'bsv-browser' | 'bsv-desktop'

let words: Set<string> | undefined
function containsPhrase(text: string) {
  const tokens = text.toLowerCase().split(/[^a-z]+/)
  if (tokens.length < 12) return false
  words ??= new Set((new Mnemonic() as unknown as { Wordlist: { value: string[] } }).Wordlist.value)
  let run = 0
  for (const token of tokens) {
    run = words.has(token) ? run + 1 : 0
    if (run >= 12) return true
  }
  return false
}

export function issueDraft(
  target: Target,
  source: Source,
  reaction: Reaction | null,
  comment: string,
  version: string,
  platform: string
) {
  const text = comment.trim()
  const base = 'https://github.com/bsv-blockchain/' + target + '/issues/new'
  if (!text) return { error: 'empty' } as const
  // Catch common accidental pastes before they reach a URL or browser history.
  if (
    containsPhrase(text) ||
    /\b(?:[a-f\d]{64,}|[13][1-9A-HJ-NP-Za-km-z]{25,34}|[5KL][1-9A-HJ-NP-Za-km-z]{50,51}|xprv[1-9A-HJ-NP-Za-km-z]+)\b/i.test(
      text
    ) ||
    /\b(?:seed phrase|recovery phrase|private key|mnemonic|password|passcode)\s*[:=]\s*\S/i.test(text)
  )
    return { error: 'sensitive' } as const
  const summary = Array.from(text.split(/\r?\n/)[0].replace(/\s+/g, ' '))
  const title = '[' + topic[source] + '] ' + summary.slice(0, 72).join('') + (summary.length > 72 ? '…' : '')
  const body = [
    text,
    '',
    '---',
    topic[source] + (reaction ? ' · ' + reactionText[reaction] : ''),
    (target === 'bsv-browser' ? 'BSV Browser' : 'BSV Browser (desktop)') + ' ' + version + ' · ' + platform
  ].join('\n')
  try {
    const url = base + '?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body)
    if (url.length > 6500) return { error: 'long' } as const
    return { title, body, url } as const
  } catch {
    return { error: 'invalid' } as const
  }
}
