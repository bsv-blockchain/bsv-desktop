import { normalizeAppLabel } from '../AppChip/useAppIdentity'

/** The site as the prompts name it: the host (and port), without scheme or app prefix. */
export function siteLabel (originator: string | undefined): string {
  return normalizeAppLabel((originator || '').trim()) || 'unknown'
}

/**
 * True for a plain http:// origin that is not this computer: the page could have been
 * changed on its way to the user. localhost and 127.0.0.1 are local development servers.
 */
export function isInsecureOrigin (originator: string | undefined): boolean {
  const value = (originator || '').trim()
  if (!/^http:\/\//i.test(value)) return false
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host !== 'localhost' && host !== '127.0.0.1'
  } catch {
    return true
  }
}
