/**
 * Small pure helpers for the lock screen (VaultGate): a password strength hint, the name of
 * this platform's biometrics, and the wait in the vault's rate-limit message.
 */

export type PasswordStrength = 'weak' | 'fair' | 'strong'

const COMMON = ['password', 'passw0rd', 'qwerty', 'azerty', 'asdf', 'zxcv', 'letmein', 'welcome', 'iloveyou', 'admin', 'monkey', 'dragon', 'abc123', 'bitcoin', 'wallet']

/** Four or more characters in a row up or down the alphabet or digits (abcd, 4321). */
function hasRun(value: string): boolean {
  const s = value.toLowerCase()
  let up = 1
  let down = 1
  for (let i = 1; i < s.length; i++) {
    const step = s.charCodeAt(i) - s.charCodeAt(i - 1)
    const alnum = /[a-z0-9]/.test(s[i]) && /[a-z0-9]/.test(s[i - 1])
    up = alnum && step === 1 ? up + 1 : 1
    down = alnum && step === -1 ? down + 1 : 1
    if (up >= 4 || down >= 4) return true
  }
  return false
}

/**
 * A rough hint, not a guarantee: length and character variety earn points, common words,
 * runs (abcd, 1234), repeats (aaa) and few distinct characters cost them.
 */
export function passwordStrength(value: string): PasswordStrength {
  if (value.length < 8) return 'weak'
  const lower = value.toLowerCase()
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(re => re.test(value)).length
  let points = (value.length >= 12 ? 1 : 0) + (value.length >= 16 ? 1 : 0) + (value.length >= 20 ? 1 : 0) + (classes - 1)
  if (COMMON.some(word => lower.includes(word)) || hasRun(value)) points -= 2
  if (/(.)\1\1/.test(value)) points -= 1
  if (new Set(value).size < Math.max(4, value.length / 3)) points -= 1
  if (points >= 4) return 'strong'
  if (points >= 2) return 'fair'
  return 'weak'
}

export type BiometricPlatform = 'mac' | 'windows' | 'other'

/** Which biometrics this computer has, by name: Touch ID on macOS, Windows Hello on Windows. */
export function biometricPlatform(platform?: string): BiometricPlatform {
  const nav: any = typeof navigator === 'undefined' ? undefined : navigator
  const p = (platform ?? nav?.userAgentData?.platform ?? nav?.platform ?? nav?.userAgent ?? '').toLowerCase()
  if (p.includes('mac') || p.includes('darwin')) return 'mac'
  if (p.includes('win')) return 'windows'
  return 'other'
}

/** The seconds to wait in the vault's "Too many attempts. Try again in N seconds." message. */
export function rateLimitSeconds(message: string | null | undefined): number | null {
  const match = /Too many attempts\. Try again in (\d+) seconds?/i.exec(message || '')
  return match ? Number(match[1]) : null
}
