/**
 * Protocol names the wallet itself gives meaning to, read for display only (never grants):
 *
 * - transaction labels (DPACP, @bsv/wallet-toolbox): "admin label apply <label>" and
 *   "admin label list <label>" at level 1, and the older "action label <label>" that covered both;
 * - card and data masking (ECPM, @bsv/ecpm-permission-module): "p ecpm <feature>".
 *
 * Everything else is an app's own protocol and keeps its own name.
 */
import type { TFunction } from 'i18next'
import { parseActionLabelPermission } from '../../utils/actionLabelPermission'

export type SpecialProtocol =
  | { kind: 'label'; operation: 'apply' | 'list' | 'both'; label: string }
  | { kind: 'ecpm'; feature: string }

const ECPM_PREFIX = 'p ecpm '

export function specialProtocol (name: unknown, level?: number): SpecialProtocol | null {
  if (typeof name !== 'string') return null
  if (name.startsWith(ECPM_PREFIX)) return { kind: 'ecpm', feature: name.slice(ECPM_PREFIX.length) }
  const label = parseActionLabelPermission(level ?? 1, name)
  return label ? { kind: 'label', operation: label.operation, label: label.label } : null
}

/** The name to show for such a protocol ("Add label: poker"), or undefined for an app's own. */
export function specialProtocolName (t: TFunction, name: unknown, level?: number): string | undefined {
  const special = specialProtocol(name, level)
  if (!special) return undefined
  if (special.kind === 'ecpm') return t('proto_ecpm_name', { feature: special.feature })
  return t(`proto_label_${special.operation}_name`, { label: special.label })
}

/** What approving lets the app do, as one sentence, or undefined for an app's own protocol. */
export function specialProtocolNote (t: TFunction, name: unknown, level?: number): string | undefined {
  const special = specialProtocol(name, level)
  if (!special) return undefined
  if (special.kind === 'ecpm') return t('perm_ecpm_note')
  return t(`perm_label_${special.operation}_note`, { label: special.label })
}
