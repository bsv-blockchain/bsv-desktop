/**
 * Text comparisons shared by the look-alike checks (recipients in Pay, site addresses in the
 * permission prompts), ported from BSV Browser (utils/lookalike.ts and the toolbox's
 * core/services/recipientCheck.ts). Pure: no DOM, no storage.
 */

/**
 * Damerau-Levenshtein distance (optimal string alignment: insertions, deletions,
 * substitutions and swaps of two neighbouring characters). With `max`, returns max + 1 as
 * soon as the distance is known to exceed it.
 */
export function damerauLevenshtein (a: string, b: string, max = Infinity): number {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > max) return max + 1
  const cols = b.length + 1
  let prevPrev: number[] = new Array(cols).fill(0)
  let prev: number[] = Array.from({ length: cols }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = new Array(cols).fill(0)
    cur[0] = i
    let rowMin = i
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prevPrev[j - 2] + 1)
      cur[j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
    prevPrev = prev
    prev = cur
  }
  return prev[cols - 1]
}

/** Cyrillic and Greek letters that render like Latin ones. */
export const CONFUSABLES: Readonly<Record<string, string>> = {
  // Cyrillic
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'з': '3', 'і': 'i', 'ї': 'i', 'ј': 'j', 'к': 'k',
  'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x',
  'ѕ': 's', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'һ': 'h', 'ӏ': 'l', 'ɡ': 'g', 'ү': 'y', 'ь': 'b',
  // Greek
  'α': 'a', 'β': 'b', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p',
  'τ': 't', 'υ': 'u', 'χ': 'x', 'ω': 'w', 'η': 'n', 'μ': 'u',
}

/** What the text imitates: confusable letters mapped to Latin, accents dropped. */
export function skeleton (text: string): string {
  let out = ''
  for (const ch of text.normalize('NFD')) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp >= 0x0300 && cp <= 0x036f) continue
    out += CONFUSABLES[ch] ?? ch
  }
  return out
}
