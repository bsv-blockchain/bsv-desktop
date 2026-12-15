/**
 * The check after "I saved my recovery phrase": a few positions, each asking for its word from four
 * choices (the right one and three other BIP39 words not in the phrase). Pure, so it can be tested
 * with a fixed random source.
 */
import { Mnemonic } from '@bsv/sdk'

export interface PhraseQuestion { position: number; answer: string; choices: string[] }

export const PHRASE_CHECK_QUESTIONS = 3
export const PHRASE_CHECK_CHOICES = 4

const BIP39: string[] = (new Mnemonic() as any).Wordlist?.value ?? []

function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Positions are 1-based and in order; a phrase too short to ask about gives no questions. */
export function makePhraseCheck(phrase: string, random: () => number = Math.random, wordlist: string[] = BIP39): PhraseQuestion[] {
  const words = phrase.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < PHRASE_CHECK_QUESTIONS) return []
  const inPhrase = new Set(words)
  const pool = wordlist.filter(word => !inPhrase.has(word))
  const positions = shuffle(words.map((_, index) => index), random).slice(0, PHRASE_CHECK_QUESTIONS).sort((a, b) => a - b)
  return positions.map(index => {
    const decoys = shuffle(pool, random).slice(0, PHRASE_CHECK_CHOICES - 1)
    return { position: index + 1, answer: words[index], choices: shuffle([words[index], ...decoys], random) }
  })
}

export function phraseCheckPassed(questions: PhraseQuestion[], picks: Record<number, string>): boolean {
  return questions.length > 0 && questions.every(question => picks[question.position] === question.answer)
}
