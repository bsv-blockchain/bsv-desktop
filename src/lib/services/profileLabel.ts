/**
 * What a recovery-phrase profile is called: its private name, else "Profile n+1" in the app's
 * language. The number follows the derivation index, as on the phone (expo-wallet-toolbox
 * `profileLabel`), so it never changes when other profiles are hidden or removed.
 *
 * Only for display. A label is never saved or sent as a name.
 */
// The global i18next instance, set up by ../i18n (imported by the app); not imported here so this stays testable.
import i18n from 'i18next'

type Translate = (key: string, options?: Record<string, unknown>) => string

const defaultTranslate: Translate = (key, options) => {
  const text = i18n.t(key, options) as string
  // Before i18n is ready (tests, early boot) i18next answers with the key itself.
  return text && text !== key ? text : `Profile ${options?.number}`
}

export function profileLabel(record: { index: number, name?: string }, t: Translate = defaultTranslate): string {
  return record.name || t('profile_label', { number: record.index + 1 })
}
