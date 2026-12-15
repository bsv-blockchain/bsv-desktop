/**
 * Pure helpers for the Messages screens (no React, no MUI), so they can be tested on their own:
 * how the list sorts chats into workspaces, channels and DMs, the rail (which item a chat lives
 * under, which item is picked, where the unread is), the
 * Threads view's groups, reaction pills, the mention picker's people, "5 min ago", the emoji
 * grid's keyboard moves, the composer's shortcuts, and channel links.
 */
import { decodeMentions, mentionsOf, plain, type FormatAction } from '../../../services/messaging/format'
import type { FrequentStore } from '../../../services/messaging/emoji'
import { generatedName } from '../../../components/sigil/sigilModel'
import { PATP_PREFIXES, PATP_SUFFIXES } from '../../../components/sigil/patp'
import { Hash, Utils } from '@bsv/sdk'

/** The fields of a chat summary these helpers read (ChatSummary has them all). */
export interface ChatLike {
  id: string
  kind: 'dm' | 'channel' | 'workspace'
  state: string
  name?: string
  lastAt: string
  unread: number
  muted?: boolean
  x?: { ws?: string; name: string; archived?: boolean }
  space?: { kind: 'channel' | 'workspace'; ws?: string }
  /** a workspace: people waiting at this profile's invite links */
  knocks?: unknown[]
}

// ── The sidebar ──────────────────────────────────────────────────────────────

export interface Sorted<C extends ChatLike> {
  /** workspaces this profile is in or joining (not requests) */
  workspaces: C[]
  /** channels, by workspace id */
  channels: Map<string, C[]>
  /** direct messages: everything outside workspaces */
  dms: C[]
}

/** The workspace a channel belongs to (from its state, or from the request or join that made it). */
export const workspaceOf = (c: ChatLike): string | undefined => (c.kind === 'channel' ? (c.x?.ws ?? c.space?.ws) : undefined)

/** Sorts chats (requests aside) for the sidebar: channels by name, DMs newest first. */
export function sortChats<C extends ChatLike> (chats: C[]): Sorted<C> {
  const workspaces: C[] = []
  const channels = new Map<string, C[]>()
  const dms: C[] = []
  for (const c of chats) {
    if (c.kind === 'workspace') workspaces.push(c)
    else if (c.kind === 'channel') {
      const ws = workspaceOf(c) ?? ''
      const list = channels.get(ws) ?? []
      list.push(c)
      channels.set(ws, list)
    } else dms.push(c)
  }
  const label = (c: C) => (c.x?.name ?? c.name ?? '').toLocaleLowerCase()
  workspaces.sort((a, b) => label(a).localeCompare(label(b)))
  for (const list of channels.values()) list.sort((a, b) => label(a).localeCompare(label(b)))
  dms.sort((a, b) => b.lastAt.localeCompare(a.lastAt))
  return { workspaces, channels, dms }
}

// ── The rail ─────────────────────────────────────────────────────────────────

/** The rail's first item: every DM, group chat and request (they're outside workspaces). */
export const DMS = 'dms'

/**
 * The rail item a chat lives under: a request or a DM under Direct messages; a channel under its
 * workspace (or under Direct messages when this profile isn't in that workspace, so it's never
 * lost); a workspace is its own item.
 */
export function railOf (c: ChatLike | undefined, workspaceIds: readonly string[]): string | undefined {
  if (!c) return undefined
  if (c.state === 'request') return DMS
  if (c.kind === 'workspace') return workspaceIds.includes(c.id) ? c.id : DMS
  if (c.kind === 'channel') {
    const ws = workspaceOf(c)
    return ws && workspaceIds.includes(ws) ? ws : DMS
  }
  return DMS
}

/** The picked rail item: the open chat's, else the one picked last on this computer (if it's still there), else Direct messages. */
export function pickRail (workspaceIds: readonly string[], stored: string | null | undefined, open?: string): string {
  const valid = (id: string | null | undefined): id is string => !!id && (id === DMS || workspaceIds.includes(id))
  if (valid(open)) return open
  if (valid(stored)) return stored
  return DMS
}

export interface RailCounts {
  /** unread DMs and group chats, plus waiting requests (and channels of workspaces you're not in) */
  dms: number
  /** per workspace: unread in its channels, plus people waiting at your invite links */
  workspaces: Map<string, number>
}

/** Where the unread is, for the rail's badges. Muted chats already count 0 in the snapshot. */
export function railCounts (chats: ChatLike[], requests: number, workspaceIds: readonly string[]): RailCounts {
  const workspaces = new Map<string, number>(workspaceIds.map(id => [id, 0]))
  let dms = requests
  for (const c of chats) {
    if (c.kind === 'workspace') {
      if (workspaces.has(c.id)) workspaces.set(c.id, workspaces.get(c.id)! + (c.knocks?.length ?? 0))
      continue
    }
    const unread = c.muted ? 0 : c.unread
    const item = railOf(c, workspaceIds)
    if (item && item !== DMS) workspaces.set(item, (workspaces.get(item) ?? 0) + unread)
    else dms += unread
  }
  return { dms, workspaces }
}

/** What a request is: a chat, or an invitation into a workspace or a channel. */
export const requestKind = (c: ChatLike): 'dm' | 'workspace' | 'channel' => (c.kind === 'workspace' || c.space?.kind === 'workspace' ? 'workspace' : c.kind === 'channel' || c.space?.kind === 'channel' ? 'channel' : 'dm')

// ── Threads view ─────────────────────────────────────────────────────────────

export interface ThreadLike { chat: string; parent: string; unread: number; lastAt?: string }

/**
 * Followed threads grouped by chat: chats with unread replies first, then by the newest reply.
 * Within a chat, unread threads first, then newest.
 */
export function groupThreads<T extends ThreadLike> (threads: T[]): Array<{ chat: string; unread: number; threads: T[] }> {
  const byChat = new Map<string, T[]>()
  for (const t of threads) byChat.set(t.chat, [...(byChat.get(t.chat) ?? []), t])
  const newest = (list: T[]) => list.reduce((m, t) => ((t.lastAt ?? '') > m ? (t.lastAt ?? '') : m), '')
  const order = (a: T, b: T) => Number(b.unread > 0) - Number(a.unread > 0) || (b.lastAt ?? '').localeCompare(a.lastAt ?? '')
  return [...byChat].map(([chat, list]) => ({ chat, unread: list.reduce((n, t) => n + t.unread, 0), threads: [...list].sort(order) }))
    .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || newest(b.threads).localeCompare(newest(a.threads)))
}

// ── Reactions ────────────────────────────────────────────────────────────────

export interface Pill { emoji: string; count: number; mine: boolean; people: string[] }

/** Reaction pills under a message, in the order they were first used; empty reactions are skipped. */
export function reactionPills (reactions: Record<string, string[]> | undefined, me: string): Pill[] {
  return Object.entries(reactions ?? {}).filter(([, people]) => people.length > 0)
    .map(([emoji, people]) => ({ emoji, count: people.length, mine: !!me && people.includes(me), people }))
}

/** Who reacted, for the pill's tooltip: you first, then the names, at most `max` before "+N". */
export function reactorNames (people: string[], me: string, nameOf: (p: string) => string, you: string, max = 10): string {
  const sorted = [...people].sort((a, b) => Number(b === me) - Number(a === me))
  const names = sorted.slice(0, max).map(p => (p === me ? you : nameOf(p)))
  return sorted.length > max ? `${names.join(', ')} +${sorted.length - max}` : names.join(', ')
}

// ── Mentions ─────────────────────────────────────────────────────────────────

/** The chat's people the `@` picker offers: not you, names matching what's typed (any word's start), at most `limit`. */
export function mentionCandidates (persons: string[], me: string, query: string, nameOf: (p: string) => string, limit = 8): Array<{ who: string; name: string }> {
  const q = query.trim().toLocaleLowerCase()
  const out: Array<{ who: string; name: string; score: number }> = []
  for (const who of persons) {
    if (who === me) continue
    const name = nameOf(who)
    const lower = name.toLocaleLowerCase()
    const score = !q ? 1 : lower.startsWith(q) ? 0 : lower.split(/[\s._-]+/).some(w => w.startsWith(q)) ? 1 : who.startsWith(q) ? 2 : -1
    if (score >= 0) out.push({ who, name, score })
  }
  return out.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, limit).map(({ who, name }) => ({ who, name }))
}

// ── Times ────────────────────────────────────────────────────────────────────

/** How long ago, as a value and unit for Intl.RelativeTimeFormat ("5 min ago", "yesterday"). */
export function agoParts (iso: string, now: number): { value: number; unit: Intl.RelativeTimeFormatUnit } {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  // Under a minute: "now" (zero minutes would read "this minute").
  if (!Number.isFinite(seconds) || seconds < 60) return { value: 0, unit: 'second' }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return { value: -minutes, unit: 'minute' }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { value: -hours, unit: 'hour' }
  const days = Math.floor(hours / 24)
  if (days < 7) return { value: -days, unit: 'day' }
  if (days < 30) return { value: -Math.floor(days / 7), unit: 'week' }
  if (days < 365) return { value: -Math.floor(days / 30), unit: 'month' }
  return { value: -Math.floor(days / 365), unit: 'year' }
}

/** "5 minutes ago", "now", "yesterday" in the app's language. */
export function ago (iso: string, now: number, format: Intl.RelativeTimeFormat): string {
  const { value, unit } = agoParts(iso, now)
  return format.format(value, unit)
}

/**
 * A message's text with mentions named as this screen names people now: its stored plain text was
 * worked out when it arrived, perhaps before names were known (a short key like "@03c2ab36").
 */
export function shownText (m: { body: string; markdown?: string }, nameOf: (key: string) => string): string {
  return m.markdown ? plain(m.markdown, nameOf) : m.body
}

/**
 * A workspace's colour, from its id (the same on every device, and kept through renames): a hue for
 * `sigilPalette`, so its tile reads as part of the same family as people's faces. The phone works
 * it out the same way (spaceModel.ts).
 */
export function spaceHue (id: string): number {
  const h = Hash.sha256(Utils.toArray(id, 'utf8'))
  return (((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0) % 360
}

/** The first line of a message, at most `max` characters (for "replied to a thread: …"). */
export function excerpt (text: string, max = 80): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

// ── Emoji grid keyboard ──────────────────────────────────────────────────────

/** Where an arrow key (or Home / End) moves in a grid of `total` cells, `cols` wide; undefined for other keys. */
export function gridMove (index: number, key: string, cols: number, total: number): number | undefined {
  if (total <= 0) return undefined
  const clamp = (n: number) => Math.max(0, Math.min(total - 1, n))
  switch (key) {
    case 'ArrowRight': return clamp(index + 1)
    case 'ArrowLeft': return clamp(index - 1)
    case 'ArrowDown': return index + cols < total ? index + cols : index
    case 'ArrowUp': return index - cols >= 0 ? index - cols : index
    case 'Home': return 0
    case 'End': return total - 1
    default: return undefined
  }
}

/** The frequent-emoji counts in localStorage (or any Storage), for frequentEmoji / noteEmojiUse. */
export function storageFrequentStore (storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, key: string): FrequentStore {
  return {
    get: () => {
      try {
        const raw = storage?.getItem(key)
        const value = raw ? JSON.parse(raw) : null
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null
        const out: Record<string, number> = {}
        for (const [emoji, n] of Object.entries(value)) if (typeof n === 'number' && Number.isFinite(n) && n > 0 && emoji.length <= 32) out[emoji] = n
        return out
      } catch { return null }
    },
    set: counts => { try { storage?.setItem(key, JSON.stringify(counts)) } catch { /* storage full or unavailable */ } },
  }
}

// ── Composer shortcuts ───────────────────────────────────────────────────────

/** ⌘B / ⌘I / ⌘⇧X (Ctrl elsewhere) to a toolbar action. */
export function shortcutAction (e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, mac: boolean): FormatAction | undefined {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (!mod || e.altKey) return undefined
  const key = e.key.toLowerCase()
  if (!e.shiftKey && key === 'b') return 'bold'
  if (!e.shiftKey && key === 'i') return 'italic'
  if (e.shiftKey && key === 'x') return 'strike'
  return undefined
}

// ── Channel links ────────────────────────────────────────────────────────────

/**
 * A link to a channel, for people already in its workspace: pasted into "Join with a link" it
 * opens the channel (or joins it, if it's open). It doesn't let anyone into the workspace.
 */

export { channelLinkUrl, parseChannelLink } from '../../../services/messaging/spaces'

/** How long a new invite link works, in days (null: until it's stopped). */
export const LINK_DAYS: Array<number | null> = [7, 30, null]

/** Where a link goes, as people should check it before it opens: its host (in ASCII, so look-alike letters show), or '' when it isn't a web link. */
export function linkHost (href: string): string {
  try { const url = new URL(href); return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : '' } catch { return '' }
}

/** "https://" in front of a bare address ("bsvb.tech/x"), for the link dialog; a link with a scheme is kept as typed. */
export const withScheme = (link: string): string => (/^[a-z][a-z0-9+.-]*:/i.test(link.trim()) ? link.trim() : `https://${link.trim()}`)

// ── Workspace pictures ───────────────────────────────────────────────────────

/** The side of a workspace picture, in pixels. */
export const ICON_SIZE = 128

/** The square in the middle of a picture (a centre crop): where to cut it from. */
export function centreSquare (width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.max(0, Math.min(width, height))
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side }
}

/** The qualities tried, best first, for each format (WebP, then JPEG for engines without WebP). */
export const ICON_QUALITIES = [0.92, 0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25]

/**
 * Encodes a picture as small as it has to be: WebP at the best quality that fits under `max`
 * characters, else JPEG the same way. `encode` is the canvas's toDataURL; an engine that can't
 * write WebP hands back PNG, which is skipped. Undefined when nothing fits.
 */
export function encodeUnder (encode: (type: 'image/webp' | 'image/jpeg', quality: number) => string, max: number): string | undefined {
  for (const type of ['image/webp', 'image/jpeg'] as const) {
    for (const quality of ICON_QUALITIES) {
      const url = encode(type, quality)
      if (!url.startsWith(`data:${type};`)) break
      if (url.length <= max) return url
    }
  }
  return undefined
}

// ── Agents ───────────────────────────────────────────────────────────────────

/** Whether any of a person's devices says it's an agent (a program acting for them, such as the CLI). */
export const hasAgentDevice = (devices: ReadonlyArray<object>): boolean => devices.some(d => (d as { kind?: unknown }).kind === 'agent')

/**
 * DMs split for the list: chats with people, and one-to-one chats with an agent (their own
 * section). A group with an agent in it stays with people.
 */
export function splitAgents<C extends { others: string[] }> (dms: C[], isAgent: (person: string) => boolean): { people: C[]; agents: C[] } {
  const people: C[] = []
  const agents: C[] = []
  for (const c of dms) (c.others.length === 1 && isAgent(c.others[0]) ? agents : people).push(c)
  return { people, agents }
}

// ── Edited, deleted, pinned ──────────────────────────────────────────────────

export interface MessageLike {
  id: string; own: boolean; kind: string; deleted?: boolean; edited?: string; failed?: boolean; thread?: string; alsoChat?: boolean
  /** still on its way: it has a temporary id, so nothing can be done to it yet */
  sending?: boolean
  request?: { paid?: unknown; cancelled?: unknown }
}

/** What a message shows and what can be done to it. `admin`: you're an admin of this channel or workspace. */
export function messageView (m: MessageLike, admin: boolean): { deleted: boolean; edited: boolean; sending: boolean; canEdit: boolean; canDelete: boolean; canReact: boolean; canPin: boolean; canCancel: boolean } {
  const deleted = !!m.deleted
  const sending = !!m.sending || m.id.startsWith('sending-')
  const live = !deleted && !sending
  return {
    deleted,
    edited: !deleted && !!m.edited,
    sending,
    canEdit: live && m.own && m.kind === 'text' && !m.failed,
    canDelete: live && (m.own || admin),
    canReact: live,
    canPin: live,
    canCancel: live && m.own && !!m.request && !m.request.paid && !m.request.cancelled,
  }
}

/** Your last message that can still be edited (for ↑ in an empty composer). */
export function lastEditable<M extends MessageLike> (messages: readonly M[]): M | undefined {
  for (let i = messages.length - 1; i >= 0; i--) if (messageView(messages[i], false).canEdit) return messages[i]
  return undefined
}

/**
 * Whether two lists of parts are the same objects, one by one (two empty lists count as the
 * same: a chat that isn't loaded gives a new empty list each time). Screens use it to tell that
 * nothing they read changed, without reading it again.
 */
export function sameParts (a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]; const y = b[i]
    if (x !== y && !(Array.isArray(x) && Array.isArray(y) && x.length === 0 && y.length === 0)) return false
  }
  return true
}

/** A workspace's default channels with one ticked or unticked (kept in directory order, at most 20). */
export function toggleDefault (defaults: readonly string[] | undefined, channel: string, on: boolean): string[] {
  const list = (defaults ?? []).filter(id => id !== channel)
  return (on ? [...list, channel] : list).slice(0, 20)
}

/**
 * Runs changes one after another, each started only when the one before has finished (failed or
 * not). For changes worked out from what's saved: two default channels ticked quickly would
 * otherwise both start from the list before either, and the second would drop the first.
 */
export function oneAtATime (): <T>(change: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(change: () => Promise<T>): Promise<T> => {
    const run = last.then(change, change)
    last = run.catch(() => undefined)
    return run
  }
}

/** A message's text for the composer when editing it: mention tokens back to "@Name", and who they name. */
export function editSource (m: { body: string; markdown?: string; mentions?: string[] }, nameOf: (who: string) => string): { source: string; picked: Array<{ name: string; who: string }> } {
  const raw = m.markdown ?? m.body
  const who = m.mentions?.length ? m.mentions : mentionsOf(raw)
  return { source: decodeMentions(raw, nameOf), picked: who.map(w => ({ who: w, name: nameOf(w) })) }
}

// ── Look-alike names ─────────────────────────────────────────────────────────

/** Letters that pass for others (Cyrillic and Greek look-alikes in both cases, digits for letters), to Latin lower case. */
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  А: 'a', В: 'b', Е: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', Х: 'x', І: 'i', Ј: 'j', Ѕ: 's', У: 'y',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'l', һ: 'h', ԛ: 'q', ԝ: 'w',
  // Greek
  Α: 'a', Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Ι: 'i', Κ: 'k', Μ: 'm', Ν: 'n', Ο: 'o', Ρ: 'p', Τ: 't', Υ: 'y', Χ: 'x',
  α: 'a', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ϲ: 'c',
  // Others
  ɡ: 'g', '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '|': 'l', '!': 'l',
}

/**
 * Characters that draw nothing: every format character (soft hyphen, zero-width ones, direction
 * marks, word joiners, tags) and the Hangul fillers. A name with one of them reads exactly like
 * the name without it.
 */
const DRAWS_NOTHING = /[\p{Cf}\u115f\u1160\u3164\uffa0]/gu
/** Characters that draw as a blank but aren't whitespace to a regular expression (the braille blank). */
const DRAWS_BLANK = /[\u2800]/g

/** A name's letters with accents, invisible characters and look-alike letters folded to Latin lower case, and a leading "~" dropped. */
function foldName (name: string): string {
  const base = name.normalize('NFKD').replace(/\p{M}/gu, '').replace(DRAWS_NOTHING, '').replace(DRAWS_BLANK, ' ')
  return [...base].map(ch => CONFUSABLE[ch] ?? ch).join('').toLowerCase().trim().replace(/^~/, '')
}

/** Letter pairs and letters that pass for one another ("rn" for "m", "i" for "l"), each to one of them. */
const lookAlikeLetters = (text: string): string => text.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[ij]/g, 'l')

/** A name boiled down to how it looks: case, accents, look-alike letters, spaces, hyphens, dots and a leading "~" set aside. */
export function nameSkeleton (name: string): string {
  return lookAlikeLetters(foldName(name)).replace(/[\s._\-·'’`"]/g, '')
}

export const looksAlike = (a: string, b: string): boolean => !!a.trim() && !!b.trim() && nameSkeleton(a) === nameSkeleton(b)

/**
 * A name someone chose, as message lines show it: as chosen, or with the start of their
 * identifier ("Alice · 03c2ab…") when it looks like the name of someone else you know (a contact,
 * a certified name, another member's chosen name, or your own).
 */
export function chosenLabel (person: string, chosen: string, others: ReadonlyArray<{ person: string; name: string }>): string {
  const clash = others.some(o => o.person !== person && looksAlike(o.name, chosen))
  return clash ? withExcerpt(chosen, person) : chosen
}

/** A name with the start of the person's identifier after it ("Alice · 03c2ab…"), to tell them apart. */
export const withExcerpt = (name: string, person: string): string => `${name} · ${person.slice(0, 6)}…`

// ── Generated names ──────────────────────────────────────────────────────────

/**
 * Where a person's shown name comes from, best first: your contact name for them; their
 * certified name; the name they chose (nobody checks it); or, with none of those, the name made
 * from their identifier (`generatedName`, the same words as their sigil).
 */
export type NameKind = 'contact' | 'certified' | 'chosen' | 'generated'
export interface PersonName { name: string; kind: NameKind }

const generatedCache = new Map<string, string>()
/** `generatedName`, remembered (names are looked up hundreds of times a render). */
export function generatedNameOf (person: string): string {
  const key = person.toLowerCase()
  let name = generatedCache.get(key)
  if (name === undefined) {
    try { name = generatedName(key) } catch { name = person.slice(0, 8) }
    if (generatedCache.size > 5000) generatedCache.clear()
    generatedCache.set(key, name)
  }
  return name
}

/**
 * Whether a name has the shape of a generated one: two words, each an @p syllable pair
 * ("Haczod Sitlet", "~haczod-sitlet", "HACZ0D SITLET"), after folding case and look-alike letters.
 */
export function looksGenerated (name: string): boolean {
  const words = foldName(name).split(/[\s._\-·]+/).filter(Boolean).map(lookAlikeLetters)
  // Written as one word ("Haczodsitlet") it still reads as one, as the phone checks it.
  const parts = words.length === 1 && words[0].length === 12 ? [words[0].slice(0, 6), words[0].slice(6)] : words
  return parts.length === 2 && parts.every(word => word.length === 6 && syllables().prefixes.has(word.slice(0, 3)) && syllables().suffixes.has(word.slice(3)))
}

/** The @p syllables as they look (`lookAlikeLetters`), so "L1dmel" or "Iidmel" still reads as "Lidmel". */
let syllableSets: { prefixes: Set<string>; suffixes: Set<string> } | null = null
const syllables = () => (syllableSets ??= { prefixes: new Set(PATP_PREFIXES.map(lookAlikeLetters)), suffixes: new Set(PATP_SUFFIXES.map(lookAlikeLetters)) })

/**
 * What a name is checked against: other people's names a chosen name mustn't pass for (contacts',
 * certified, chosen ones in your chats, yours), and the generated names of everyone known (chat
 * members, people knocking or asking, contacts, you), keyed by how they look.
 */
export interface NameContext {
  names: ReadonlyArray<{ person: string; name: string }>
  generated: ReadonlyMap<string, readonly string[]>
}

export function nameContext (names: ReadonlyArray<{ person: string; name: string }>, persons: Iterable<string>): NameContext {
  const generated = new Map<string, string[]>()
  const seen = new Set<string>()
  for (const raw of persons) {
    const person = raw?.toLowerCase()
    if (!person || seen.has(person)) continue
    seen.add(person)
    const skeleton = nameSkeleton(generatedNameOf(person))
    const list = generated.get(skeleton)
    if (list) list.push(person); else generated.set(skeleton, [person])
  }
  return { names, generated }
}

/** A chosen or certified name that could pass for a generated one: shaped like one, or looking like a known person's. */
export function borrowsGenerated (name: string, context: NameContext): boolean {
  return looksGenerated(name) || context.generated.has(nameSkeleton(name))
}

/**
 * The name Messages shows for a person, and what kind it is. A contact name is yours, so it's
 * shown as it is. A certified or chosen name that could pass for a generated name gets the start
 * of their identifier; a chosen one also when it looks like someone else's name. A generated name
 * gets it when someone else known has the same one.
 */
export function resolvePersonName (person: string, sources: { contact?: string; certified?: string; chosen?: string }, context: NameContext): PersonName {
  const contact = sources.contact?.trim()
  if (contact) return { name: contact, kind: 'contact' }
  const certified = sources.certified?.trim()
  if (certified) return { name: borrowsGenerated(certified, context) ? withExcerpt(certified, person) : certified, kind: 'certified' }
  const chosen = sources.chosen?.trim()
  if (chosen) {
    const label = chosenLabel(person, chosen, context.names)
    return { name: label === chosen && borrowsGenerated(chosen, context) ? withExcerpt(chosen, person) : label, kind: 'chosen' }
  }
  const generated = generatedNameOf(person)
  const self = person.toLowerCase()
  const shared = context.generated.get(nameSkeleton(generated))?.some(other => other !== self)
  return { name: shared ? withExcerpt(generated, person) : generated, kind: 'generated' }
}

/**
 * What "Name this person" starts with: your contact name for them; else their certified or chosen
 * name, but only when Messages shows it as it is. A name shown with the start of their identifier
 * (it passes for someone else's, or for a generated name) starts empty, so one Save can't turn a
 * look-alike into a contact name that's shown plainly everywhere.
 */
export function namePrefill (sources: { contact?: string; certified?: string; chosen?: string }, shown: string): string {
  const contact = sources.contact?.trim()
  if (contact) return contact
  const theirs = sources.certified?.trim() || sources.chosen?.trim() || ''
  return theirs && theirs === shown ? theirs : ''
}

// ── Payment cards ────────────────────────────────────────────────────────────

/**
 * How a payment card reads. Your own and verified ones say it plainly ("You paid", "paid you",
 * in green); a card from someone else that your wallet hasn't confirmed only says they say so,
 * in neutral colours. Cards between two other people can't be checked here, so they say so too.
 */
export function paymentView (p: { to: string; verified?: boolean }, own: boolean, me: string): { verified: boolean; key: 'msg_payment_you_paid' | 'msg_payment_paid_you' | 'msg_payment_claims_you' | 'msg_payment_claims_other' } {
  if (own) return { verified: true, key: 'msg_payment_you_paid' }
  if (p.to === me) return p.verified ? { verified: true, key: 'msg_payment_paid_you' } : { verified: false, key: 'msg_payment_claims_you' }
  return { verified: false, key: 'msg_payment_claims_other' }
}
