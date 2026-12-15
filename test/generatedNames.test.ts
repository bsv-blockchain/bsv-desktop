import { describe, expect, it } from 'vitest'
import { generatedName } from '../src/lib/components/sigil/sigilModel'
import { isPatpWord } from '../src/lib/components/sigil/patp'
import { peopleKey } from '../src/lib/pages/Dashboard/Messages/names'
import type { MessengerSnapshot } from '../src/lib/services/messaging/messenger'
import { borrowsGenerated, looksGenerated, nameContext, namePrefill, nameSkeleton, resolvePersonName, spaceHue, withExcerpt } from '../src/lib/pages/Dashboard/Messages/messagesModel'

const HACZOD = '02854dc3740d8d8d330498f81de838c11d5a6153ac52655b694ec43b6a1d04598b'
const FOTDUC = '038ed62c17b13e3d38d77a18170f13bbc2e70c249c1c5195ed3df97706a6fe196f'
const BITDEN = '03c2ab36a581374029eea6da70a16bdce09f5968e0a550dcd8ec2bb7a00a84cf5f'
/** Another key ending in the same four bytes as HACZOD: the same seed, so the same generated name. */
const HACZOD_TWIN = '03' + '11'.repeat(28) + HACZOD.slice(-8)

const none = nameContext([], [])

describe('generated names', () => {
  it('match the phone app for the same identity keys', () => {
    expect(generatedName(HACZOD)).toBe('Haczod Sitlet')
    expect(generatedName(FOTDUC)).toBe('Fotduc Hacrec')
    expect(generatedName(BITDEN)).toBe('Bitden Hocdex')
    expect(generatedName(HACZOD.toUpperCase())).toBe('Haczod Sitlet')
  })
  it('come from the sigil seed (the last four bytes)', () => {
    expect(HACZOD_TWIN).toMatch(/^0[23][0-9a-f]{64}$/)
    expect(generatedName(HACZOD_TWIN)).toBe('Haczod Sitlet')
  })
})

describe('person names: order and kinds', () => {
  it('prefers your contact name, then the certified name, then the chosen one, then the generated one', () => {
    const all = { contact: 'Mum', certified: 'Jane Citizen', chosen: 'Janey' }
    expect(resolvePersonName(HACZOD, all, none)).toEqual({ name: 'Mum', kind: 'contact' })
    expect(resolvePersonName(HACZOD, { ...all, contact: '  ' }, none)).toEqual({ name: 'Jane Citizen', kind: 'certified' })
    expect(resolvePersonName(HACZOD, { chosen: 'Janey' }, none)).toEqual({ name: 'Janey', kind: 'chosen' })
    expect(resolvePersonName(HACZOD, {}, none)).toEqual({ name: 'Haczod Sitlet', kind: 'generated' })
  })
  it('still marks a chosen name that looks like a contact\'s', () => {
    const context = nameContext([{ person: FOTDUC, name: 'Alice' }], [FOTDUC, HACZOD])
    expect(resolvePersonName(HACZOD, { chosen: 'A1ice' }, context)).toEqual({ name: withExcerpt('A1ice', HACZOD), kind: 'chosen' })
  })
})

describe('person names: two people with one generated name', () => {
  it('adds the start of the identifier to both', () => {
    const context = nameContext([], [HACZOD, HACZOD_TWIN, FOTDUC])
    expect(resolvePersonName(HACZOD, {}, context).name).toBe(`Haczod Sitlet · ${HACZOD.slice(0, 6)}…`)
    expect(resolvePersonName(HACZOD_TWIN, {}, context).name).toBe(`Haczod Sitlet · ${HACZOD_TWIN.slice(0, 6)}…`)
    expect(resolvePersonName(FOTDUC, {}, context).name).toBe('Fotduc Hacrec')
  })
  it('leaves a generated name alone when only that person has it', () => {
    expect(resolvePersonName(HACZOD, {}, nameContext([], [HACZOD, HACZOD.toUpperCase()])).name).toBe('Haczod Sitlet')
  })
})

describe('person names: borrowing a generated name', () => {
  const known = nameContext([], [HACZOD, FOTDUC])
  it('marks a chosen name equal to someone known\'s generated name, however it is written', () => {
    for (const chosen of ['Haczod Sitlet', 'haczod sitlet', '~haczod-sitlet', 'HACZ0D SIT1ET', 'Haczod-Sitlet', 'Haczod Sitiet', 'haczodsitlet']) {
      expect(resolvePersonName(BITDEN, { chosen }, known), chosen).toEqual({ name: withExcerpt(chosen, BITDEN), kind: 'chosen' })
    }
  })
  it('marks a certified name the same way', () => {
    expect(resolvePersonName(BITDEN, { certified: 'Fotduc Hacrec' }, known)).toEqual({ name: withExcerpt('Fotduc Hacrec', BITDEN), kind: 'certified' })
  })
  it('marks any name shaped like a generated one, known or not', () => {
    expect(looksGenerated('Lidmel Tasbyt')).toBe(true)
    expect(looksGenerated('Haczodsitlet')).toBe(true)
    expect(looksGenerated('Haczod Sitlet Junior')).toBe(false)
    expect(looksGenerated('~lidmel-tasbyt')).toBe(true)
    expect(looksGenerated('L1dmel  Tasbyt')).toBe(true)
    expect(resolvePersonName(BITDEN, { chosen: 'Lidmel Tasbyt' }, none).name).toBe(withExcerpt('Lidmel Tasbyt', BITDEN))
    expect(resolvePersonName(BITDEN, { certified: 'Lidmel Tasbyt' }, none).name).toBe(withExcerpt('Lidmel Tasbyt', BITDEN))
  })
  it('sees through characters that draw nothing or draw as a space', () => {
    // A soft hyphen, a word joiner and other format characters draw nothing; a braille blank draws as a space.
    for (const chosen of ['Haczod Sitlet­', 'Haczod⠀Sitlet', 'Hac­zod Sitlet', 'Haczod Sitlet᠎', 'Haczod Sit\u{e0041}let']) {
      expect(borrowsGenerated(chosen, known), JSON.stringify(chosen)).toBe(true)
      expect(resolvePersonName(BITDEN, { chosen }, known).name, JSON.stringify(chosen)).toBe(withExcerpt(chosen, BITDEN))
    }
    expect(looksGenerated('Lidmel⠀Tasbyt­')).toBe(true)
    // The same for a chosen name that passes for a contact's.
    const contacts = nameContext([{ person: FOTDUC, name: 'Alice' }], [FOTDUC, HACZOD])
    expect(resolvePersonName(HACZOD, { chosen: 'Alice­' }, contacts).name).toBe(withExcerpt('Alice­', HACZOD))
  })
  it('leaves ordinary names alone', () => {
    for (const name of ['Alice Smith', 'Haczod', 'Haczod Sitlet Jones', 'Bob', 'Zodzod Zodzod']) {
      expect(looksGenerated(name), name).toBe(false)
      expect(borrowsGenerated(name, known), name).toBe(false)
    }
    expect(resolvePersonName(BITDEN, { chosen: 'Alice Smith' }, known)).toEqual({ name: 'Alice Smith', kind: 'chosen' })
  })
  it('never marks your own contact names (you chose them)', () => {
    expect(resolvePersonName(BITDEN, { contact: 'Haczod Sitlet' }, known)).toEqual({ name: 'Haczod Sitlet', kind: 'contact' })
    expect(resolvePersonName(BITDEN, { contact: 'Lidmel Tasbyt', chosen: 'Fotduc Hacrec' }, known)).toEqual({ name: 'Lidmel Tasbyt', kind: 'contact' })
  })
  it('knows the @p syllables and sets a leading "~" aside when comparing', () => {
    expect(isPatpWord('haczod')).toBe(true)
    expect(isPatpWord('sitlet')).toBe(true)
    expect(isPatpWord('zodhac')).toBe(false)
    expect(isPatpWord('alices')).toBe(false)
    expect(nameSkeleton('~Haczod-Sitlet')).toBe(nameSkeleton('Haczod Sitlet'))
  })
})

describe('Name this person: what the field starts with', () => {
  const context = nameContext([{ person: FOTDUC, name: 'Alice' }], [FOTDUC, HACZOD, BITDEN])
  const shown = (person: string, sources: { contact?: string; certified?: string; chosen?: string }) => namePrefill(sources, resolvePersonName(person, sources, context).name)
  it('your contact name, else their certified or chosen name as shown', () => {
    expect(shown(HACZOD, { contact: 'Mum', chosen: 'Janey' })).toBe('Mum')
    expect(shown(HACZOD, { certified: 'Jane Citizen', chosen: 'Janey' })).toBe('Jane Citizen')
    expect(shown(HACZOD, { chosen: 'Janey' })).toBe('Janey')
    expect(shown(HACZOD, {})).toBe('')
  })
  it('starts empty for a name shown as a look-alike, so one Save can\'t make it a plain contact name', () => {
    expect(shown(HACZOD, { chosen: 'A1ice' })).toBe('')
    expect(shown(BITDEN, { chosen: 'Haczod Sitlet' })).toBe('')
    expect(shown(BITDEN, { certified: 'Lidmel Tasbyt' })).toBe('')
  })
})

describe('look-alike checks follow who is about', () => {
  const snap = (persons: string[]) => ({ chats: [{ persons }], requests: [] }) as unknown as MessengerSnapshot
  it('see a newcomer even when someone else left at the same time (same head count)', () => {
    expect(peopleKey(snap([FOTDUC, HACZOD]))).not.toBe(peopleKey(snap([FOTDUC, BITDEN])))
    expect(peopleKey(snap([FOTDUC, HACZOD]))).toBe(peopleKey(snap([HACZOD, FOTDUC])))
  })
})

describe('workspace colours', () => {
  // The phone's spaceModel.spaceHue must give these same hues (messagesSpaces.test.ts there).
  it('comes from the workspace id, the same on every device', () => {
    expect(spaceHue('36b0e89d-cbba-4a7a-83b3-bd7e1e81e665')).toBe(144)
    expect(spaceHue('ws-alpha')).toBe(216)
    expect(spaceHue('ws-beta')).toBe(137)
    expect(spaceHue('')).toBe(50)
  })
})
