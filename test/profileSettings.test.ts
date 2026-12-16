import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeSettingsProfile, effectiveNotifications, forgetProfileOverrides, parseProfileSettings, readProfileOverrides,
  setActiveSettingsProfile, writeProfileOverrides, PROFILE_SETTINGS_CHANGED_EVENT, PROFILE_SETTINGS_KEY,
} from '../src/lib/utils/profileSettings'
import { NOTIFICATIONS_KEY, readAppNotificationsEnabled, readNotificationsEnabled } from '../src/lib/utils/notificationSettings'

const A = '02' + 'ab'.repeat(32)
const B = '03' + '5c'.repeat(32)
const memory = () => { const map = new Map<string, string>(); return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } }
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('per-profile overrides', () => {
  it('follow the app by default (nothing stored)', () => {
    const store = memory()
    expect(readProfileOverrides(A, store)).toEqual({})
    expect(effectiveNotifications(false, {})).toBe(false)
  })

  it('set, change and clear one field at a time, and tell the readers', () => {
    const store = memory()
    const target = new EventTarget()
    const heard = vi.fn()
    target.addEventListener(PROFILE_SETTINGS_CHANGED_EVENT, heard)
    writeProfileOverrides(A, { notifications: false }, store, target)
    expect(readProfileOverrides(A, store)).toEqual({ notifications: false })
    expect(readProfileOverrides(B, store)).toEqual({})
    writeProfileOverrides(A, { notifications: true }, store, target)
    expect(readProfileOverrides(A, store)).toEqual({ notifications: true })
    expect(heard).toHaveBeenCalledTimes(2)
    // Clearing the last field leaves no entry behind.
    forgetProfileOverrides(A, store, target)
    expect(store.map.has(PROFILE_SETTINGS_KEY)).toBe(false)
  })

  it('"off" is a choice of its own, not "follow the app"', () => {
    expect(effectiveNotifications(true, { notifications: false })).toBe(false)
  })

  it('ignore bad keys and values, and unreadable storage', () => {
    const store = memory()
    writeProfileOverrides('not-a-key', { notifications: false }, store)
    writeProfileOverrides(A, { notifications: 'yes' as any }, store)
    expect(store.map.size).toBe(0)
    expect(parseProfileSettings({ [A]: { notifications: false }, junk: { notifications: true }, [B]: {} })).toEqual({ [A]: { notifications: false } })
    // An idle lock time saved by an older version is dropped: the wallet has no lock timer now.
    expect(parseProfileSettings({ [A]: { autoLockMinutes: 30 }, [B]: { autoLockMinutes: 5, notifications: true } })).toEqual({ [B]: { notifications: true } })
    expect(parseProfileSettings([1, 2])).toEqual({})
    store.setItem(PROFILE_SETTINGS_KEY, '{broken')
    expect(readProfileOverrides(A, store)).toEqual({})
    expect(readProfileOverrides(A, { getItem: () => { throw new Error('blocked') } })).toEqual({})
    expect(readProfileOverrides(A, null)).toEqual({})
  })
})

describe('notifications read the open profile\'s choice', () => {
  beforeEach(() => { vi.stubGlobal('window', new EventTarget()) })
  afterEach(() => { setActiveSettingsProfile(null); vi.unstubAllGlobals() })

  it('applies the registered profile\'s choice over the app-wide one', () => {
    const store = memory()
    expect(readNotificationsEnabled(store)).toBe(true)
    writeProfileOverrides(A, { notifications: false }, store)
    expect(readNotificationsEnabled(store)).toBe(true) // no profile open yet
    setActiveSettingsProfile(A)
    expect(activeSettingsProfile()).toBe(A)
    expect(readNotificationsEnabled(store)).toBe(false)
    expect(readAppNotificationsEnabled(store)).toBe(true)
    // A profile that follows the app gets the app's choice.
    store.setItem(NOTIFICATIONS_KEY, 'off')
    writeProfileOverrides(B, { notifications: true }, store)
    expect(readNotificationsEnabled(store, B)).toBe(true)
    setActiveSettingsProfile('junk')
    expect(activeSettingsProfile()).toBeNull()
    expect(readNotificationsEnabled(store)).toBe(false)
  })

  it('announces a change of open profile', () => {
    const heard = vi.fn()
    ;(window as unknown as EventTarget).addEventListener(PROFILE_SETTINGS_CHANGED_EVENT, heard)
    setActiveSettingsProfile(A)
    setActiveSettingsProfile(A)
    setActiveSettingsProfile(B)
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('the Settings switch shows and changes the app-wide value; the menu registers the open profile', () => {
    expect(read('components/shell/NotificationsSwitch.tsx')).toContain('readAppNotificationsEnabled()')
    expect(read('navigation/Menu.tsx')).toContain('setActiveSettingsProfile(activeKey)')
    const page = read('pages/Dashboard/WalletSettings/index.tsx')
    expect(page).not.toContain('ProfileAutoLockControl')
    expect(page).toContain('<ProfileNotificationsControl identityKey={identityKey}')
  })
})
