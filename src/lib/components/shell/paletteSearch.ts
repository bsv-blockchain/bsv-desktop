/**
 * Search, ranking, grouping and recents for the command palette (CommandPalette.tsx).
 * Pure, so it can be tested without a DOM.
 *
 * Ranking, best first, within each field (title, then keywords, then subtitle):
 *   1. the field starts with the query          "pay"    → "Payments"
 *   2. a word in the field starts with it       "net"    → "Switch network"
 *   3. every query word starts a word           "sw net" → "Switch network"
 *   4. the query appears anywhere               "work"   → "Switch network"
 *   5. the query's letters appear in order      "bkup"   → "Backup and recovery"
 * Case and accents are ignored. Keywords and subtitles count only from 3 up (see scoreCommand).
 */
import type { Command } from './commands'

export type Searchable = Pick<Command, 'id' | 'title' | 'subtitle' | 'keywords'>

const normalise = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** How well one field matches: 0 for no match; higher is better (tiers 1 to 5, plus a fraction for fuzzy matches). */
export function fieldScore(field: string, query: string): number {
  const text = normalise(field)
  const q = normalise(query)
  if (!q || !text) return 0
  if (text.startsWith(q)) return 5
  const fieldWords = words(text)
  if (fieldWords.some(word => word.startsWith(q))) return 4
  const queryWords = words(q)
  if (queryWords.length > 1 && queryWords.every(qw => fieldWords.some(word => word.startsWith(qw)))) return 3
  if (text.includes(q)) return 2
  // Fuzzy: every letter in order. Tighter matches (fewer gaps) score a little higher.
  const letters = q.replace(/\s+/g, '')
  let at = -1
  let gaps = 0
  for (const ch of letters) {
    const next = text.indexOf(ch, at + 1)
    if (next < 0) return 0
    if (at >= 0 && next > at + 1) gaps++
    at = next
  }
  return 1 + 0.5 / (1 + gaps)
}

/** Word starts and up (tiers 3 to 5): what keywords and subtitles must reach to count. */
const WORD_TIER = 3
const atWordStart = (score: number) => (score >= WORD_TIER ? score : 0)

/**
 * The command's score for a query: its best field, title first. 0 = not a match.
 * Only the title matches loosely (inside a word, or letters in order): keywords and subtitles are
 * long lists of words and sentences, where "collect" finds its letters in almost anything, so they
 * count only where a word starts with what was typed. Search-only commands (each setting, listed
 * once something is typed) are held to that on their title too.
 */
export function scoreCommand(command: Searchable & { searchOnly?: boolean }, query: string): number {
  const looseTitle = fieldScore(command.title, query)
  const title = command.searchOnly ? atWordStart(looseTitle) : looseTitle
  const keyword = Math.max(0, ...(command.keywords || []).map(k => atWordStart(fieldScore(k, query))))
  const subtitle = command.subtitle ? atWordStart(fieldScore(command.subtitle, query)) : 0
  // A field's tier decides; at the same tier the title beats keywords, which beat the subtitle.
  return Math.max(title ? title * 10 + 2 : 0, keyword ? keyword * 10 + 1 : 0, subtitle ? subtitle * 10 : 0)
}

/**
 * Commands matching the query, best first. With no query: every command, recently run ones
 * first (most recent first), the rest in their given order.
 */
export function searchCommands<T extends Searchable>(commands: T[], query: string, recent: string[] = []): T[] {
  const recentRank = (id: string) => { const i = recent.indexOf(id); return i < 0 ? Infinity : i }
  const indexed = commands.map((command, index) => ({ command, index, score: query.trim() ? scoreCommand(command, query) : 1 }))
  return indexed
    .filter(entry => entry.score > 0 && (query.trim() || !(entry.command as { searchOnly?: boolean }).searchOnly))
    .sort((a, b) => (b.score - a.score) || (recentRank(a.command.id) - recentRank(b.command.id)) || (a.index - b.index))
    .map(entry => entry.command)
}

export type GroupId = 'recent' | Command['section']
export interface CommandGroup<T> { id: GroupId; commands: T[] }

const SECTION_ORDER: Command['section'][] = ['page', 'navigate', 'wallet', 'apps', 'help']

/**
 * The palette's groups, in display order:
 *   - no query: Recent (up to `recent.length`), then this page's actions, then the other sections;
 *     a recent command is shown once, under Recent;
 *   - a query: this page's matches first, then each other section, ordered by its best match.
 * Empty groups are left out.
 */
export function groupCommands<T extends Searchable & { section: Command['section'] }>(commands: T[], query: string, recent: string[] = []): CommandGroup<T>[] {
  const results = searchCommands(commands, query, recent)
  const bySection = (list: T[]) => SECTION_ORDER.map(id => ({ id, commands: list.filter(c => c.section === id) as T[] })).filter(g => g.commands.length)
  if (!query.trim()) {
    const recentCommands = recent.map(id => results.find(c => c.id === id)).filter((c): c is T => !!c)
    const rest = results.filter(c => !recentCommands.includes(c))
    const groups: CommandGroup<T>[] = bySection(rest)
    return recentCommands.length ? [{ id: 'recent', commands: recentCommands }, ...groups] : groups
  }
  const groups = bySection(results)
  // Results are already sorted, so each group's first entry is its best; keep "page" on top.
  const best = (g: CommandGroup<T>) => results.indexOf(g.commands[0])
  return groups.sort((a, b) => (a.id === 'page' ? -1 : b.id === 'page' ? 1 : best(a) - best(b)))
}

/* Recently run commands, kept in localStorage. */

export const RECENT_COMMANDS_KEY = 'bsv-desktop:palette-recent'
export const RECENT_LIMIT = 8

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
const defaultStorage = (): StorageLike | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage)

/** The id moved to the front, without duplicates, at most `limit` long. */
export function pushRecent(list: string[], id: string, limit = RECENT_LIMIT): string[] {
  return [id, ...list.filter(item => item !== id)].slice(0, limit)
}

export function loadRecent(storage: StorageLike | undefined = defaultStorage()): string[] {
  try {
    const value = JSON.parse(storage?.getItem(RECENT_COMMANDS_KEY) || '[]')
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, RECENT_LIMIT) : []
  } catch { return [] }
}

export function rememberRecent(id: string, storage: StorageLike | undefined = defaultStorage()): string[] {
  const next = pushRecent(loadRecent(storage), id)
  try { storage?.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next)) } catch { /* private mode or full: recents are a nicety */ }
  return next
}

/**
 * One row per action: when a page registers an action the shell also offers globally (Pay, Get
 * paid, Appearance…), keep the page's copy, which is listed first under the current screen.
 */
export function dedupeCommands<T extends { title: string; section: string }>(commands: T[]): T[] {
  const pageTitles = new Set(commands.filter(c => c.section === 'page').map(c => c.title.trim().toLowerCase()))
  const seen = new Set<string>()
  return commands.filter(c => {
    const key = c.title.trim().toLowerCase()
    if (c.section !== 'page' && pageTitles.has(key)) return false
    const id = `${c.section}|${key}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
