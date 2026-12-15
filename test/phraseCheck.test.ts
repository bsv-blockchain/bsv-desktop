import { describe, expect, it } from 'vitest'
import { makePhraseCheck, phraseCheckPassed, PHRASE_CHECK_CHOICES, PHRASE_CHECK_QUESTIONS } from '../src/lib/pages/Greeter/phraseCheckModel'

const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident'
const seeded = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }

describe('recovery phrase check', () => {
  it('asks about three distinct positions in order, each with four choices including the answer', () => {
    const questions = makePhraseCheck(phrase, seeded(42))
    const words = phrase.split(' ')
    expect(questions).toHaveLength(PHRASE_CHECK_QUESTIONS)
    const positions = questions.map(q => q.position)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(new Set(positions).size).toBe(PHRASE_CHECK_QUESTIONS)
    for (const q of questions) {
      expect(q.answer).toBe(words[q.position - 1])
      expect(q.choices).toHaveLength(PHRASE_CHECK_CHOICES)
      expect(new Set(q.choices).size).toBe(PHRASE_CHECK_CHOICES)
      expect(q.choices).toContain(q.answer)
      // decoys never come from the phrase itself, so no choice is ambiguous
      expect(q.choices.filter(c => words.includes(c))).toEqual([q.answer])
    }
  })

  it('passes only when every pick is right', () => {
    const questions = makePhraseCheck(phrase, seeded(7))
    const right = Object.fromEntries(questions.map(q => [q.position, q.answer]))
    expect(phraseCheckPassed(questions, right)).toBe(true)
    expect(phraseCheckPassed(questions, { ...right, [questions[0].position]: 'zoo' })).toBe(false)
    expect(phraseCheckPassed(questions, {})).toBe(false)
    expect(phraseCheckPassed([], {})).toBe(false)
  })
})
