/**
 * "Until I lock" for grouped requests (master #148's toolbox session grants, merged into our
 * prompts): the group's items are remembered so the same requests keep being answered after the
 * toolbox's 30-minute session ends, the app's access page lists them, End now forgets them, and
 * the request log reads a session grant as "Until I lock". Also the display names for transaction
 * labels and data masking (protocolKinds.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/WalletContext', () => ({ DEFAULT_PERMISSIONS_CONFIG: {} }))
vi.mock('@bsv/btms-permission-module-ui', () => ({ BtmsPermissionPrompt: () => null }))

import { PermissionQueueManager } from '../src/lib/services/PermissionQueueManager'
import { setBlockedAppsScope } from '../src/lib/components/permissions/blockedApps'
import { gatePermissionRequest } from '../src/lib/components/permissions/requestGate'
import { createSessionGrants, groupSessionKeys, sessionGrants, sessionKey } from '../src/lib/components/permissions/sessionGrants'
import { grantOutcome } from '../src/lib/components/permissions/requestLog'
import { SESSION_GRANT_MS } from '../src/lib/components/permissions/promptDuration'
import { specialProtocol, specialProtocolName, specialProtocolNote } from '../src/lib/components/permissions/protocolKinds'

const ALICE = '02' + 'aa'.repeat(32)
const group = {
  protocolPermissions: [
    { protocolID: [2, 'chess moves'] as [number, string], description: 'Sign moves' },
    { protocolID: [1, 'chess scores'] as [number, string], counterparty: 'anyone' },
  ],
  basketAccess: [{ basket: 'chess games' }],
  certificateAccess: [{ type: 'Y2VydA==', verifierPublicKey: '03' + 'cc'.repeat(32), fields: ['name'] }],
}

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  vi.stubGlobal('window', { setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(), dispatchEvent: vi.fn() })
  setBlockedAppsScope(() => ALICE)
  sessionGrants.clear()
})
afterEach(() => {
  setBlockedAppsScope(() => undefined)
  sessionGrants.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a grouped request approved Until I lock', () => {
  it('remembers each item under the key the same single request would have', () => {
    const keys = groupSessionKeys(group, 'https://chess.example', ALICE)
    expect(keys).toHaveLength(4)
    // A level-2 item with no counterparty is "self", as the toolbox reads it.
    expect(keys[0]).toBe(sessionKey('protocol', { originator: 'chess.example', protocolID: [2, 'chess moves'], counterparty: 'self' }, ALICE))
    // Level 1 is not tied to a counterparty.
    expect(keys[1]).toBe(sessionKey('protocol', { originator: 'chess.example', protocolID: [1, 'chess scores'], counterparty: 'someone' }, ALICE))
    expect(keys[2]).toBe(sessionKey('basket', { originator: 'chess.example', basket: 'chess games' }, ALICE))
  })

  it('answers the same single requests, and the same group again, without a prompt', () => {
    sessionGrants.add(groupSessionKeys(group, 'chess.example', ALICE))
    expect(gatePermissionRequest('protocol', { requestID: 'p1', originator: 'chess.example', protocolID: [2, 'chess moves'], counterparty: 'self' })).toBe('grant-session')
    expect(gatePermissionRequest('basket', { requestID: 'b1', originator: 'chess.example', basket: 'chess games' })).toBe('grant-session')
    expect(gatePermissionRequest('group', { requestID: 'g1', originator: 'chess.example', permissions: group })).toBe('grant-session')
    // Another app, another item, or a spending limit still asks.
    expect(gatePermissionRequest('group', { requestID: 'g2', originator: 'other.example', permissions: group })).toBe('ask')
    expect(gatePermissionRequest('group', { requestID: 'g3', originator: 'chess.example', permissions: { ...group, basketAccess: [{ basket: 'new' }] } })).toBe('ask')
    expect(gatePermissionRequest('group', { requestID: 'g4', originator: 'chess.example', permissions: { ...group, spendingAuthorization: { amount: 100 } } })).toBe('ask')
  })

  it('a repeat group is granted as a toolbox session again, with no prompt', async () => {
    sessionGrants.add(groupSessionKeys(group, 'chess.example', ALICE))
    const queue = new PermissionQueueManager()
    const pm = { grantGroupedPermission: vi.fn(async () => {}), grantPermission: vi.fn(async () => {}) }
    queue.setPermissionsManager(pm as any)
    await queue.groupPermissionCallback({ requestID: 'g1', originator: 'chess.example', permissions: group as any })
    await vi.waitFor(() => expect(pm.grantGroupedPermission).toHaveBeenCalledWith({ requestID: 'g1', granted: group, sessionDurationMs: SESSION_GRANT_MS }))
    expect(queue.getSnapshot().groupPermissionRequests).toHaveLength(0)
  })

  it('lists one app\'s approvals and End now forgets only them', () => {
    const grants = createSessionGrants()
    const seen = vi.fn()
    grants.subscribe(seen)
    grants.add(groupSessionKeys(group, 'chess.example', ALICE))
    grants.add([sessionKey('basket', { originator: 'other.example', basket: 'x' }, ALICE)])
    expect(seen).toHaveBeenCalledTimes(2)
    expect(grants.entries('chess.example', ALICE)).toEqual([
      { kind: 'protocol', level: 2, name: 'chess moves', counterparty: 'self' },
      { kind: 'protocol', level: 1, name: 'chess scores', counterparty: '' },
      { kind: 'basket', name: 'chess games' },
      { kind: 'certificate', name: 'Y2VydA==' },
    ])
    expect(grants.entries('chess.example', '03' + 'dd'.repeat(32))).toEqual([])
    expect(grants.forgetApp('chess.example', ALICE)).toBe(4)
    expect(grants.entries('chess.example', ALICE)).toEqual([])
    expect(grants.entries('other.example', ALICE)).toHaveLength(1)
  })
})

describe('the request log', () => {
  it('reads a toolbox session grant as Until I lock', () => {
    expect(grantOutcome('grantGrouped', { granted: group, sessionDurationMs: SESSION_GRANT_MS })).toEqual({ outcome: 'session' })
    expect(grantOutcome('grant', { requestID: '1', sessionDurationMs: SESSION_GRANT_MS })).toEqual({ outcome: 'session' })
    expect(grantOutcome('grantGrouped', { granted: group, expiry: 0 })).toEqual({ outcome: 'remembered', duration: 'always' })
  })
})

describe('protocols the wallet gives meaning to', () => {
  const t = ((key: string, v?: Record<string, string>) => `${key}${v ? ' ' + JSON.stringify(v) : ''}`) as any
  it('reads transaction labels and data masking, and leaves app protocols alone', () => {
    expect(specialProtocol('admin label apply poker', 1)).toEqual({ kind: 'label', operation: 'apply', label: 'poker' })
    expect(specialProtocol('admin label list poker', 1)).toEqual({ kind: 'label', operation: 'list', label: 'poker' })
    expect(specialProtocol('action label poker', 1)).toEqual({ kind: 'label', operation: 'both', label: 'poker' })
    expect(specialProtocol('admin label apply poker', 2)).toBeNull()
    expect(specialProtocol('p ecpm mental poker deal', 2)).toEqual({ kind: 'ecpm', feature: 'mental poker deal' })
    expect(specialProtocol('chess moves', 2)).toBeNull()
    expect(specialProtocolName(t, 'admin label list poker', 1)).toBe('proto_label_list_name {"label":"poker"}')
    expect(specialProtocolName(t, 'p ecpm deal', 2)).toBe('proto_ecpm_name {"feature":"deal"}')
    expect(specialProtocolNote(t, 'chess moves', 2)).toBeUndefined()
  })
})
