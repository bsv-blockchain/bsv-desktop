/**
 * What the registry says about a protocol, basket or certificate type: its human name, icon,
 * description and documentation, from the registry operators the user trusts (the most
 * trusted answer wins), cached in localStorage.
 *
 * One implementation for ProtoChip, BasketChip, CertificateChip and the permission prompts
 * (through `useRegistryInfo`), with the chips' cache keys, so they share one cache. Lookups
 * in flight are shared too, so a prompt and a chip asking at once make one request.
 */
import { RegistryClient, type SecurityLevel, type WalletInterface } from '@bsv/sdk'

export type TrustedCertifier = { identityKey: string; trust?: number }

export interface RegistryInfo {
  name?: string
  iconURL?: string
  description?: string
  documentationURL?: string
  /** certificate definitions only */
  type?: string
  fields?: Record<string, any>
}

/** The result whose registry operator the user trusts most; the first on a tie. */
export function mostTrusted<T> (results: T[], trusted: TrustedCertifier[]): T | undefined {
  let pick = 0
  let best = -Infinity
  for (let i = 0; i < results.length; i++) {
    const op = (results[i] as any)?.registryOperator
    const trust = trusted.find(x => x.identityKey === op)?.trust ?? 0
    if (trust > best) { best = trust; pick = i }
  }
  return results[pick]
}

const inFlight = new Map<string, Promise<RegistryInfo | null>>()

/** Runs `lookup` once per key at a time. */
function shared (key: string, lookup: () => Promise<RegistryInfo | null>): Promise<RegistryInfo | null> {
  const existing = inFlight.get(key)
  if (existing) return existing
  const p = lookup().finally(() => inFlight.delete(key))
  inFlight.set(key, p)
  return p
}

function readCache (key: string): RegistryInfo | null {
  const cached = window.localStorage.getItem(key)
  return cached ? JSON.parse(cached) : null
}

interface LookupArgs {
  wallet: WalletInterface
  adminOriginator: string
  trustedCertifiers: TrustedCertifier[]
  /** called first with the cached entry, if there is one */
  onCached?: (info: RegistryInfo) => void
}

export const protocolCacheKey = (protocolID: string, securityLevel: number) => `protocolInfo_${protocolID}_${securityLevel}`
export const basketCacheKey = (basketID: string) => `basketInfo_${basketID}`
export const certificateCacheKey = (certType: string | undefined, registryOperators: string[], profileId: unknown) =>
  `certData_${certType}_${registryOperators.join('_')}+${String(profileId)}`

/**
 * A protocol's registry entry. Shows the cached entry, then always asks again.
 * Resolves null when no trusted operator has registered it; throws if the lookup fails.
 */
export async function loadProtocolInfo ({ wallet, adminOriginator, trustedCertifiers, onCached, protocolID, securityLevel }: LookupArgs & { protocolID: string; securityLevel: number }): Promise<RegistryInfo | null> {
  const cacheKey = protocolCacheKey(protocolID, securityLevel)
  const cached = readCache(cacheKey)
  if (cached) onCached?.(cached)
  return shared(cacheKey, async () => {
    const registrant = new RegistryClient(wallet, undefined, adminOriginator)
    const results = await registrant.resolve('protocol', {
      protocolID: [securityLevel as SecurityLevel, protocolID],
      registryOperators: trustedCertifiers.map(x => x.identityKey)
    })
    const trusted = mostTrusted(results, trustedCertifiers)
    if (!trusted) return null
    const info = { name: trusted.name, iconURL: trusted.iconURL, description: trusted.description, documentationURL: trusted.documentationURL }
    window.localStorage.setItem(cacheKey, JSON.stringify(info))
    return info
  })
}

/** A basket's registry entry. Shows the cached entry, then always asks again. */
export async function loadBasketInfo ({ wallet, adminOriginator, trustedCertifiers, onCached, basketID }: LookupArgs & { basketID: string }): Promise<RegistryInfo | null> {
  const cacheKey = basketCacheKey(basketID)
  const cached = readCache(cacheKey)
  if (cached) onCached?.(cached)
  return shared(cacheKey, async () => {
    const registrant = new RegistryClient(wallet, undefined, adminOriginator)
    const results = await registrant.resolve('basket', {
      basketID,
      registryOperators: trustedCertifiers.map(x => x.identityKey)
    })
    if (!results || results.length === 0) return null
    const basket = mostTrusted(results, trustedCertifiers)!
    const info = { name: basket.name, iconURL: basket.iconURL, description: basket.description, documentationURL: basket.documentationURL }
    window.localStorage.setItem(cacheKey, JSON.stringify(info))
    return info
  })
}

/**
 * A certificate type's definition. A cached definition is returned as it is, without asking
 * again (as CertificateChip always did).
 */
export async function loadCertificateInfo ({ wallet, adminOriginator, trustedCertifiers, certType, profileId }: Omit<LookupArgs, 'onCached'> & { certType: string | undefined; profileId: unknown }): Promise<RegistryInfo | null> {
  const registryOperators = trustedCertifiers.map(x => x.identityKey)
  const cacheKey = certificateCacheKey(certType, registryOperators, profileId)
  const cached = readCache(cacheKey)
  if (cached) return cached
  return shared(cacheKey, async () => {
    const registrant = new RegistryClient(wallet, undefined, adminOriginator)
    const results = await registrant.resolve('certificate', { type: certType as string, registryOperators }) as RegistryInfo[]
    if (!Array.isArray(results) || !results.length) return null
    const c = mostTrusted(results, trustedCertifiers)!
    window.localStorage.setItem(cacheKey, JSON.stringify(c))
    return c
  })
}
