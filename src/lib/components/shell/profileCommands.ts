/**
 * "Switch to <profile>" in the ⌘K palette, one per other profile, with ⌃1–⌃9 (Alt+1–9 off macOS)
 * for the first nine profiles in list order (profileShortcut in shortcuts.ts). The open profile is
 * never offered. Menu.tsx registers these and runs them through the profiles sheet's own switch.
 */
import type { Command } from './commands'
import { profileShortcut } from './shortcuts'

export interface ProfileLike {
  id: number[]
  name: string
  identityKey?: string
  active?: boolean
}

/** A profile's stable command id (its id path, e.g. 'wallet.switch-profile.0,2'). */
export const profileCommandId = (profile: Pick<ProfileLike, 'id'>) => `wallet.switch-profile.${profile.id.join(',')}`

/** Whether `profile` is the open one: its own flag, or the open identity key. */
function isOpen(profile: ProfileLike, activeIdentityKey?: string): boolean {
  return !!profile.active || (!!activeIdentityKey && profile.identityKey === activeIdentityKey)
}

/** The shortcut for each profile in list order (the open one keeps its number, so numbers never shift). */
export function profileShortcuts(profiles: ProfileLike[], mac: boolean): (string | undefined)[] {
  return profiles.map((_, index) => profileShortcut(index, mac))
}

export function buildProfileCommands(
  profiles: ProfileLike[],
  options: { mac: boolean; activeIdentityKey?: string; title: (name: string) => string; icon?: Command['icon']; perform: (profile: ProfileLike) => void },
): Command[] {
  return profiles.flatMap((profile, index): Command[] => {
    if (isOpen(profile, options.activeIdentityKey)) return []
    return [{
      id: profileCommandId(profile),
      section: 'wallet',
      title: options.title(profile.name),
      icon: options.icon,
      keywords: ['profile', 'switch', 'identity', 'account', profile.name],
      shortcut: profileShortcut(index, options.mac),
      perform: () => options.perform(profile),
    }]
  })
}

/** The profile a profile shortcut points to, or null when there is none or it is the open one. */
export function profileForShortcut(profiles: ProfileLike[], index: number | null, activeIdentityKey?: string): ProfileLike | null {
  if (index === null || index < 0 || index >= profiles.length) return null
  const profile = profiles[index]
  return isOpen(profile, activeIdentityKey) ? null : profile
}
