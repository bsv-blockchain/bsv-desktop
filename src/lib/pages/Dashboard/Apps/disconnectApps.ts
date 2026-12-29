import { AccessChangeCancelled } from '../../../services/reviewedDebit'
/**
 * "Disconnect unused apps": take back everything each app was granted.
 *
 * It finds the same permission tokens the per-app Manage access page lists (its Protocols,
 * Spending, Baskets and Certificates tabs: listProtocolPermissions, listSpendingAuthorizations,
 * listBasketAccess and listCertificateAccess, each for the app's bare domain) and revokes them
 * through one reviewed transaction per app. Never retry a failed batch as individual charges.
 *
 * Revoking spends each token on chain, so it can't be undone: there's no undo, only the
 * confirmation before it. The app asks again the next time it needs something.
 */
import type { PermissionToken } from '@bsv/wallet-toolbox-client'
import { isTrialTransferHost } from '../../../../../integrations/color-ttn/bridge'
import { forgetDeviceGrantsFor } from '../../../components/permissions/deviceGrants'
import { sessionGrants } from '../../../components/permissions/sessionGrants'
import { blockHost, currentBlockScope } from '../../../components/permissions/blockedApps'

/** The parts of WalletPermissionsManager this uses (a fake in tests). */
export interface PermissionsRevoker {
  listProtocolPermissions(args: { originator: string }): Promise<PermissionToken[]>
  listBasketAccess(args: { originator: string }): Promise<PermissionToken[]>
  listCertificateAccess(args: { originator: string }): Promise<PermissionToken[]>
  listSpendingAuthorizations(args: { originator: string }): Promise<PermissionToken[]>
  revokePermission(token: PermissionToken): Promise<void>
  /** A single reviewed transaction for this app. */
  revokePermissions?(tokens: PermissionToken[]): Promise<PermissionToken[]>
  /** ends the toolbox's session grants ("Until I lock" groups, data masking) for an app */
  revokeSessionPermissions?(originator?: string): void
}

export interface DisconnectResult {
  domain: string
  /** tokens found */
  found: number
  /** tokens revoked */
  revoked: PermissionToken[]
  /** every token found was revoked (an app with none counts as done) */
  done: boolean
  cancelled?: boolean
}

/** The originator as the Manage access page asks for it: the domain without a protocol. */
export const originatorOf = (domain: string) => domain.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')

const outpoint = (token: PermissionToken) => `${token.txid}.${token.outputIndex}`

/** Everything an app holds, each token once. A list that fails throws: nothing is revoked half-seen. */
export async function appPermissionTokens(manager: PermissionsRevoker, domain: string): Promise<PermissionToken[]> {
  const originator = originatorOf(domain)
  const lists = await Promise.all([
    manager.listProtocolPermissions({ originator }),
    manager.listBasketAccess({ originator }),
    manager.listCertificateAccess({ originator }),
    manager.listSpendingAuthorizations({ originator }),
  ])
  const seen = new Set<string>()
  return lists.flat().filter(token => {
    if (!token || seen.has(outpoint(token))) return false
    seen.add(outpoint(token))
    return true
  })
}

/**
 * Forgets what lets an app in without a token: approvals kept on this computer (when their token
 * couldn't be saved) and "Until I lock" approvals, ours and the toolbox's. Disconnect does it, and
 * so does revoking on the Permissions page (which lists tokens only). Never throws.
 */
export function forgetRememberedApprovals(manager: Pick<PermissionsRevoker, 'revokeSessionPermissions'> | null | undefined, domain: string): void {
  const app = originatorOf(domain)
  if (isTrialTransferHost(app)) window.dispatchEvent(new CustomEvent('studio-disconnect', { detail: app }))
  try { forgetDeviceGrantsFor(domain) } catch { /* nothing kept */ }
  try { sessionGrants.forgetApp(blockHost(originatorOf(domain)), currentBlockScope()) } catch { /* nothing held */ }
  try { manager?.revokeSessionPermissions?.(originatorOf(domain)) } catch { /* nothing held */ }
}

/** Revokes everything one app holds. Never throws: a failure shows as `done: false`. */
export async function disconnectApp(manager: PermissionsRevoker, domain: string): Promise<DisconnectResult> {
  let tokens: PermissionToken[]
  try { tokens = await appPermissionTokens(manager, domain) }
  catch (problem) {
    console.warn('[Apps] Couldn\'t list what this app can do:', domain, problem)
    return { domain, found: 0, revoked: [], done: false }
  }
  let revoked: PermissionToken[] = []
  if (tokens.length) {
    if (!manager.revokePermissions || tokens.some(token => originatorOf(token.originator) !== originatorOf(domain))) {
      return { domain, found: tokens.length, revoked, done: false }
    }
    try { revoked = (await manager.revokePermissions(tokens)) ?? [] }
    catch (error) {
      return { domain, found: tokens.length, revoked, done: false, cancelled: error instanceof AccessChangeCancelled }
    }
  }
  const gone = new Set(revoked.map(outpoint))
  const done = tokens.every(token => gone.has(outpoint(token)))
  if (done) forgetRememberedApprovals(manager, domain)
  return { domain, found: tokens.length, revoked, done }
}

/** One app after another (each revocation is a wallet transaction), reporting progress. */
export async function disconnectApps(manager: PermissionsRevoker, domains: string[], onProgress?: (finished: number, total: number) => void): Promise<DisconnectResult[]> {
  const results: DisconnectResult[] = []
  for (const domain of domains) {
    results.push(await disconnectApp(manager, domain))
    onProgress?.(results.length, domains.length)
    if (!results[results.length - 1].done) break
  }
  return results
}
