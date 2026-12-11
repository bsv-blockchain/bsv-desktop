import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeSettingsProfile, effectiveAutoLockMinutes, effectiveNotifications, forgetProfileOverrides, parseProfileSettings, readProfileOverrides,
  setActiveSettingsProfile, writeProfileOverrides, PROFILE_SETTINGS_CHANGED_EVENT, PROFILE_SETTINGS_KEY,
} from '../src/lib/utils/profileSettings'
import { AUTO_LOCK_KEY, readAutoLockMinutes, readEffectiveAutoLockMinutes } from '../src/lib/components/shell/autoLock'
import { NOTIFICATIONS_KEY, readAppNotificationsEnabled, readNotificationsEnabled } from '../src/lib/utils/notificationSettings'

const A = '02' + 'ab'.repeat(32)
const B = '03' + '5c'.repeat(32)
const memory = () => { const map = new Map<string, string>(); return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) }, removeItem: (k: string) => { map.delete(k) } } }
const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

describe('per-profile overrides', () => {
  it('follow the app by default (nothing stored)', () => {
    const store = memory()
    expect(readProfileOverrides(A, store)).toEqual({})
    expect(effectiveAutoLockMinutes(15, {})).toBe(15)
    expect(effectiveNotifications(false, {})).toBe(false)
  })

  it('set, change and clear one field at a time, and tell the readers', () => {
    const store = memory()
    const target = new EventTarget()
    const heard = vi.fn()
    target.addEventListener(PROFILE_SETTINGS_CHANGED_EVENT, heard)
    writeProfileOverrides(A, { autoLockMinutes: 5 }, store, target)
    writeProfileOverrides(A, { notifications: false }, store, target)
    expect(readProfileOverrides(A, store)).toEqual({ autoLockMinutes: 5, notifications: false })
    expect(readProfileOverrides(B, store)).toEqual({})
    writeProfileOverrides(A, { autoLockMinutes: null }, store, target)
    expect(readProfileOverrides(A, store)).toEqual({ notifications: false })
    expect(heard).toHaveBeenCalledTimes(3)
    // Clearing the last field leaves no entry behind.
    forgetProfileOverrides(A, store, target)
    expect(store.map.has(PROFILE_SETTINGS_KEY)).toBe(false)
  })

  it('0 minutes ("never") is a choice of its own, not "follow the app"', () => {
    expect(effectiveAutoLockMinutes(15, { autoLockMinutes: 0 })).toBe(0)
    expect(effectiveNotifications(true, { notifications: false })).toBe(false)
  })

  it('ignore bad keys and values, and unreadable storage', () => {
    const store = memory()
    writeProfileOverrides('not-a-key', { autoLockMinutes: 5 }, store)
    writeProfileOverrides(A, { autoLockMinutes: -3, notifications: 'yes' as any }, store)
    expect(store.map.size).toBe(0)
    expect(parseProfileSettings({ [A]: { autoLockMinutes: 30, notifications: 1 }, junk: { autoLockMinutes: 5 }, [B]: {} })).toEqual({ [A]: { autoLockMinutes: 30 } })
    expect(parseProfileSettings([1, 2])).toEqual({})
    store.setItem(PROFILE_SETTINGS_KEY, '{broken')
    expect(readProfileOverrides(A, store)).toEqual({})
    expect(readProfileOverrides(A, { getItem: () => { throw new Error('blocked') } })).toEqual({})
    expect(readProfileOverrides(A, null)).toEqual({})
  })
})

describe('auto-lock reads the open profile\'s choice', () => {
  it('uses the profile\'s minutes when they are one of the offered choices, else the app\'s', () => {
    const store = memory()
    store.setItem(AUTO_LOCK_KEY, '15')
    expect(readEffectiveAutoLockMinutes(A, store)).toBe(15)
    expect(readEffectiveAutoLockMinutes(null, store)).toBe(15)
    writeProfileOverrides(A, { autoLockMinutes: 5 }, store)
    expect(readEffectiveAutoLockMinutes(A, store)).toBe(5)
    expect(readEffectiveAutoLockMinutes(B, store)).toBe(15)
    writeProfileOverrides(A, { autoLockMinutes: 0 }, store)
    expect(readEffectiveAutoLockMinutes(A, store)).toBe(0)
    // Not an offered choice: back to the app's.
    writeProfileOverrides(A, { autoLockMinutes: 7 }, store)
    expect(readEffectiveAutoLockMinutes(A, store)).toBe(15)
    // The app-wide reader (Settings) is unchanged by any profile.
    expect(readAutoLockMinutes(store)).toBe(15)
  })

  it('the idle timer follows the open profile and its changes', () => {
    const hook = read('components/shell/useAutoLock.ts')
    expect(hook).toContain('readEffectiveAutoLockMinutes(profileKey)')
    expect(hook).toContain('PROFILE_SETTINGS_CHANGED_EVENT')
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
    expect(page).toContain('<ProfileAutoLockControl identityKey={identityKey}')
    expect(page).toContain('<ProfileNotificationsControl identityKey={identityKey}')
  })
})
