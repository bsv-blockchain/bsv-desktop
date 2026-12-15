import type { Certifier } from '@bsv/wallet-toolbox-client'

/** Build a trusted certifier from the Add Provider form (BRC-68 manifest or manual entry). */
export function buildTrustedCertifier({ name, description, icon, identityKey }: {
  name: string
  description: string
  icon: string
  identityKey: string
}): Certifier {
  // Typed (not cast) so a field-name drift against Certifier fails to compile.
  return { name, description, iconUrl: icon, identityKey, trust: 5 }
}

/**
 * Entries added before the iconUrl fix were saved with a non-standard `icon`
 * field, so fall back to it to keep their icon rendering.
 */
export function certifierIconUrl(entity: Certifier & { icon?: string }): string | undefined {
  return entity.iconUrl || entity.icon
}

/**
 * Undo for removing `entity`: puts it back where it stood in `before` (the list it was removed
 * from): right after the nearest provider that preceded it and is still in `current`, else right
 * before the nearest one that followed it, else at its old index. Other removals and undos made
 * in between therefore don't shuffle the order. Already back: unchanged.
 */
export function restoreRemovedCertifier<T>(current: T[], before: T[], entity: T): T[] {
  if (current.includes(entity)) return current
  const at = before.indexOf(entity)
  let insertAt = at === -1 ? current.length : Math.min(at, current.length)
  if (at !== -1) {
    const pred = before.slice(0, at).reverse().find(e => current.includes(e))
    const succ = before.slice(at + 1).find(e => current.includes(e))
    if (pred !== undefined) insertAt = current.indexOf(pred) + 1
    else if (succ !== undefined) insertAt = current.indexOf(succ)
  }
  return [...current.slice(0, insertAt), entity, ...current.slice(insertAt)]
}
