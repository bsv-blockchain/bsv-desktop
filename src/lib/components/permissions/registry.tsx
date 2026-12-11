/**
 * Registry metadata in the permission prompts: a protocol's, basket's or certificate type's
 * human name, icon and description, through the same loaders (and cache) as ProtoChip,
 * BasketChip and CertificateChip. Until a lookup answers, or when it fails or finds nothing,
 * everything here falls back to the raw ID or renders nothing: it never blocks a prompt and
 * never leaves an empty line.
 */
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { Box, Typography } from '@mui/material'
import { Img } from '@bsv/uhrp-react'
import { WalletContext } from '../../WalletContext'
import { loadBasketInfo, loadCertificateInfo, loadProtocolInfo, type RegistryInfo } from '../../utils/registryInfo'
import { PermissionNote } from './PermissionSheet'

export type RegistryKind = 'protocol' | 'basket' | 'certificate'

/** Answers already seen this session, so a second prompt or row shows them at once. */
const seen = new Map<string, RegistryInfo>()
const keyOf = (kind: RegistryKind, id: string, level?: number) => `${kind}:${level ?? ''}:${id}`

/** The registry entry for `id`, or null while pending, on failure, or when none is registered. */
export function useRegistryInfo (kind: RegistryKind, id: string | undefined, securityLevel?: number): RegistryInfo | null {
  const { managers, settings, adminOriginator, activeProfile } = useContext(WalletContext)
  const key = id ? keyOf(kind, id, securityLevel) : ''
  const [info, setInfo] = useState<RegistryInfo | null>(() => (key && seen.get(key)) || null)
  const trustedCertifiers = settings?.trustSettings?.trustedCertifiers

  useEffect(() => {
    setInfo((key && seen.get(key)) || null)
    if (!id || !trustedCertifiers) return
    let cancelled = false
    const apply = (next: RegistryInfo | null) => {
      if (!next || cancelled) return
      seen.set(key, next)
      setInfo(next)
    }
    const common = { adminOriginator, trustedCertifiers, onCached: apply }
    let lookup: Promise<RegistryInfo | null> | undefined
    if (kind === 'protocol' && managers.permissionsManager && typeof securityLevel === 'number') {
      lookup = loadProtocolInfo({ ...common, wallet: managers.permissionsManager, protocolID: id, securityLevel })
    } else if (kind === 'basket' && managers.permissionsManager) {
      lookup = loadBasketInfo({ ...common, wallet: managers.permissionsManager, basketID: id })
    } else if (kind === 'certificate' && managers.walletManager && activeProfile) {
      lookup = loadCertificateInfo({ wallet: managers.walletManager, adminOriginator, trustedCertifiers, certType: id, profileId: activeProfile.id })
    }
    lookup?.then(apply).catch(error => console.debug('Registry lookup failed; showing the raw ID:', error))
    return () => { cancelled = true }
  }, [key, kind, id, securityLevel, managers.permissionsManager, managers.walletManager, adminOriginator, trustedCertifiers, activeProfile])

  return info
}

const nonEmpty = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined

/** The registry's icon in a small rounded tile, or `fallback` when there is none or it fails to load. */
export function RegistryIcon ({ url, fallback = null, size = 20 }: { url?: string; fallback?: ReactNode; size?: number }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => { setFailed(false) }, [url])
  if (!nonEmpty(url) || failed) return <>{fallback}</>
  return (
    <Box aria-hidden="true" sx={{ width: size, height: size, flexShrink: 0, borderRadius: '5px', overflow: 'hidden', display: 'inline-flex' }}>
      <Img src={url!} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setFailed(true)} />
    </Box>
  )
}

/** The registry's description as the summary line under the question; nothing until there is one. */
export function RegistryDescription ({ info }: { info: RegistryInfo | null }) {
  const description = nonEmpty(info?.description)
  return description ? <PermissionNote>{description}</PermissionNote> : null
}

/**
 * A readable name with its icon, and the raw ID under it in monospace when the two differ.
 * `fallbackName` is used before (or instead of) the registry's name; the raw ID otherwise.
 */
export function RegistryLabel ({ info, id, fallbackName, align = 'right' }: { info: RegistryInfo | null; id: string; fallbackName?: string; align?: 'left' | 'right' }) {
  const name = nonEmpty(info?.name) ?? nonEmpty(fallbackName) ?? id
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', alignItems: align === 'right' ? 'flex-end' : 'flex-start', minWidth: 0, maxWidth: '100%' }}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, minWidth: 0, maxWidth: '100%' }}>
        <RegistryIcon url={info?.iconURL} size={18} />
        <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{name}</Box>
      </Box>
      {name !== id && (
        <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 400, fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', textAlign: align }}>
          {id}
        </Typography>
      )}
    </Box>
  )
}

/** A protocol's name (registry, else the raw name), for rows that look one up per item. */
export function ResolvedProtocolName ({ id, level }: { id: string; level: number }) {
  const info = useRegistryInfo('protocol', id, level)
  return <>{nonEmpty(info?.name) ?? id}</>
}

/** A protocol's registry icon, else `fallback`. */
export function ResolvedProtocolIcon ({ id, level, fallback }: { id: string; level: number; fallback: ReactNode }) {
  const info = useRegistryInfo('protocol', id, level)
  return <RegistryIcon url={info?.iconURL} fallback={fallback} size={18} />
}

/** A registry description, raw ID and any extra lines, looked up per item. */
export function ResolvedDetails ({ kind, id, level, children }: { kind: RegistryKind; id: string; level?: number; children?: ReactNode }) {
  const info = useRegistryInfo(kind, id, level)
  return (
    <>
      <RegistryDescription info={info} />
      {children}
      <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 0.5, fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere' }}>{id}</Typography>
    </>
  )
}

/** One item's readable label (icon, name, raw ID), looked up per item. */
export function ResolvedLabel ({ kind, id, level, fallbackName }: { kind: RegistryKind; id: string; level?: number; fallbackName?: string }) {
  const info = useRegistryInfo(kind, id, level)
  return <RegistryLabel info={info} id={id} align="left" fallbackName={fallbackName} />
}
