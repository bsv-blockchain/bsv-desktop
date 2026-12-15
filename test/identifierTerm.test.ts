/**
 * "Identifier" is the word people see for their identity key. This keeps the English copy from
 * drifting back to "identity key" (outside the few technical places that keep it), and keeps the
 * clickable <id>…</id> term in step across all 12 languages.
 */
import { describe, test, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const ROOT = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(ROOT, 'src/lib/i18n/translations.ts'), 'utf-8')
const LANGUAGES = ['en', 'es', 'fr', 'pt', 'zh', 'hi', 'bn', 'ar', 'ru', 'id', 'ja', 'pl']

/** Keys that may still say "identity key" in English, and why. */
const KEEP_IDENTITY_KEY: Record<string, string> = {
  // the app permission, named as the protocol names it
  permissions_identity_key: 'permission name',
  // My Identity → advanced: the everyday / privileged keys
  identity_section_title_keys: 'advanced keys section',
  identity_label_everyday_key: 'advanced keys section',
  identity_label_privileged_key: 'advanced keys section',
  identity_button_privileged_key_reason: 'advanced keys section',
  identity_privileged_summary: 'advanced keys section',
  a11y_identity_copy_everyday_key: 'advanced keys section',
  a11y_identity_copy_privileged_key: 'advanced keys section',
  // the Mandala overlay operator's key (network settings)
  setsearch_net_mandala_key: 'overlay operator key',
  setsearch_kw_network_mandala_key: 'overlay operator key',
  // the one bridge: "Your identifier (identity key) is …"
  identifier_sheet_what: 'bridges the two terms',
  identifier_sheet_theirs_what: 'bridges the two terms (someone else\'s identifier)',
}

function sections(): Map<string, string> {
  const out = new Map<string, string>()
  const starts = [...source.matchAll(/\nconst ([a-z]{2}) = \{/g)]
  starts.forEach((m, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index! : source.indexOf('\nconst supportedLanguages')
    out.set(m[1], source.slice(m.index!, end))
  })
  return out
}

function entries(section: string): Map<string, string> {
  const out = new Map<string, string>()
  const re = /^\s{4}(\w+): (['"])((?:[^\\]|\\.)*?)\2,?\s*$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(section)) !== null) out.set(m[1], m[3])
  return out
}

const byLang = new Map([...sections()].map(([lang, text]) => [lang, entries(text)]))
const en = byLang.get('en')!

describe('identifier wording', () => {
  test('English copy says "identifier", not "identity key", outside the allowed keys', () => {
    const offenders = [...en].filter(([key, value]) => /identity key/i.test(value) && !(key in KEEP_IDENTITY_KEY) && !key.startsWith('setsearch_kw_'))
    expect(offenders.map(([key, value]) => `${key}: ${value}`)).toEqual([])
  })

  test('search keywords that mention "identity key" also find "identifier"', () => {
    const missing = [...en].filter(([key, value]) => key.startsWith('setsearch_kw_') && /identity key/i.test(value) && !(key in KEEP_IDENTITY_KEY) && !/identifier/.test(value))
    expect(missing.map(([key]) => key)).toEqual([])
  })

  test('the Pay recipient hint makes "identifier" clickable', () => {
    expect(en.get('payy_recipient_help')).toBe('A name, @handle, email, <id>identifier</id>, payment link or BSV address.')
  })
})

describe('<id> term', () => {
  const tagged = [...en].filter(([, value]) => value.includes('<id>')).map(([key]) => key)

  test('some copy uses it', () => {
    expect(tagged.length).toBeGreaterThan(0)
  })

  for (const lang of LANGUAGES) {
    test(`${lang}: every tagged key has exactly one well-formed <id>…</id>, and no other key has one`, () => {
      const values = byLang.get(lang)!
      const problems: string[] = []
      for (const [key, value] of values) {
        const opens = value.split('<id>').length - 1
        const closes = value.split('</id>').length - 1
        const shouldHave = tagged.includes(key)
        if (shouldHave && !(opens === 1 && closes === 1 && /<id>[^<]+<\/id>/.test(value))) problems.push(`${key}: ${value}`)
        if (!shouldHave && (opens || closes)) problems.push(`${key} has <id> but English doesn't`)
      }
      for (const key of tagged) if (!values.has(key)) problems.push(`${key} missing`)
      expect(problems).toEqual([])
    })
  }

  test('every tagged key is rendered with Trans and IdentifierTerm, never t()', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.tsx?$/.test(entry.name) && !full.includes(`${path.sep}i18n${path.sep}`)) files.push(full)
      }
    }
    walk(path.join(ROOT, 'src/lib'))
    const problems: string[] = []
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf-8')
      for (const key of tagged) {
        if (new RegExp(`\\bt\\(['"\`]${key}['"\`]`).test(text)) problems.push(`${path.relative(ROOT, file)} uses t('${key}')`)
        if (text.includes(`'${key}'`) || text.includes(`"${key}"`)) {
          if (!text.includes('IdentifierTerm')) problems.push(`${path.relative(ROOT, file)} renders ${key} without IdentifierTerm`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})
