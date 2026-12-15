import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  SOON_DAYS, appOf, appsRevoked, canRenew, countByFilter, expiryState, groupByApp, matchesFilter, matchesSearch, planRevoke, relativeWhen, revokePlan, summarize, toRows,
  type PermissionRow,
} from '../src/lib/pages/Dashboard/Permissions/permissionsModel'

const NOW = Date.UTC(2026, 11, 7, 12)
const DAY = 86_400_000
const secs = (ms: number) => Math.floor(ms / 1000)

let n = 0
const token = (fields: Record<string, unknown>) => ({ txid: `tx${++n}`, outputIndex: 0, tx: [], outputScript: '', satoshis: 1, expiry: 0, ...fields }) as any

const spend = token({ originator: 'https://Shop.example', authorizedAmount: 5000 })
const cert = token({ originator: 'shop.example', certType: 'Y2VydA==', certFields: ['email', 'name'], verifier: '02ab', expiry: secs(NOW + 5 * DAY) })
const proto = token({ originator: 'game.example', protocol: 'todo tokens', securityLevel: 2, counterparty: 'self', expiry: secs(NOW - DAY) })
const basket = token({ originator: 'game.example', basketName: 'inventory', expiry: secs(NOW + 90 * DAY) })
const rows = toRows({ spending: [spend], certificate: [cert], protocol: [proto, proto], basket: [basket] })
const byKind = (kind: string) => rows.find(row => row.kind === kind) as PermissionRow

describe('rows', () => {
  test('one row per token, kinds kept, apps as bare domains', () => {
    expect(rows.map(row => row.kind)).toEqual(['spending', 'certificate', 'protocol', 'basket'])
    expect(byKind('spending').app).toBe('shop.example')
    expect(appOf('HTTPS://Game.Example/')).toBe('game.example')
  })
  test('a list that failed (missing) just adds nothing', () => {
    expect(toRows({ protocol: [proto] })).toHaveLength(1)
  })
})

describe('expiry', () => {
  test('0 is never, past is expired, within the window is soon', () => {
    expect(expiryState(0, NOW).state).toBe('never')
    expect(expiryState(secs(NOW - 1000), NOW).state).toBe('expired')
    expect(expiryState(secs(NOW + (SOON_DAYS - 1) * DAY), NOW).state).toBe('soon')
    expect(expiryState(secs(NOW + (SOON_DAYS + 1) * DAY), NOW).state).toBe('later')
  })
  test('only expired, non-spending grants can be renewed', () => {
    expect(canRenew(byKind('protocol'), NOW)).toBe(true)
    expect(canRenew(byKind('certificate'), NOW)).toBe(false) // expiring soon, not yet expired
    expect(canRenew(byKind('basket'), NOW)).toBe(false)
    expect(canRenew(byKind('spending'), NOW)).toBe(false)
  })
  test('relative wording picks a sensible unit', () => {
    expect(relativeWhen(NOW + 12 * DAY, NOW)).toBe('in 12 days')
    expect(relativeWhen(NOW - 3 * 3_600_000, NOW)).toBe('3 hours ago')
    expect(relativeWhen(NOW + 120 * DAY, NOW)).toBe('in 4 months')
  })
})

describe('filters, search, groups, summary', () => {
  test('filters by kind and by attention', () => {
    const pick = (filter: any) => rows.filter(row => matchesFilter(row, filter, NOW)).map(row => row.kind)
    expect(pick('spending')).toEqual(['spending'])
    expect(pick('identity')).toEqual(['certificate'])
    expect(pick('data')).toEqual(['protocol', 'basket'])
    expect(pick('expiring')).toEqual(['certificate', 'protocol'])
    expect(countByFilter(rows, NOW)).toEqual({ all: 4, spending: 1, identity: 1, data: 2, expiring: 2 })
  })
  test('search matches app name, domain, raw IDs and shown words, every term', () => {
    expect(matchesSearch(byKind('basket'), 'inventory', 'Game')).toBe(true)
    expect(matchesSearch(byKind('basket'), 'game inv', '')).toBe(true)
    expect(matchesSearch(byKind('certificate'), 'email')).toBe(true)
    expect(matchesSearch(byKind('spending'), 'spend', '', 'Spend up to 5,000 sats a month')).toBe(true)
    expect(matchesSearch(byKind('spending'), 'inventory')).toBe(false)
    expect(matchesSearch(byKind('spending'), '   ')).toBe(true)
  })
  test('grouped by app name, spending first, then by expiry', () => {
    const groups = groupByApp(rows, app => (app === 'game.example' ? 'Arcade' : 'Shop'))
    expect(groups.map(group => group.name)).toEqual(['Arcade', 'Shop'])
    expect(groups[1].rows.map(row => row.kind)).toEqual(['spending', 'certificate'])
    expect(groups[0].rows.map(row => row.kind)).toEqual(['protocol', 'basket'])
  })
  test('summary counts permissions, apps and what needs attention', () => {
    expect(summarize(rows, NOW)).toEqual({ permissions: 4, apps: 2, expiringSoon: 2 })
    expect(summarize([], NOW)).toEqual({ permissions: 0, apps: 0, expiringSoon: 0 })
  })
})

describe('bulk revoke', () => {
  test('plan: one batch per app, each permission once', () => {
    const plan = planRevoke([...rows, rows[0]])
    expect(plan.total).toBe(4)
    expect(plan.batches.map(batch => [batch.app, batch.rows.length])).toEqual([['shop.example', 2], ['game.example', 2]])
  })
  test('batched through revokePermissions, with progress per app', async () => {
    const calls: number[] = []
    const progress: number[] = []
    const manager = { revokePermission: async () => { throw new Error('unused') }, revokePermissions: async (tokens: any[]) => { calls.push(tokens.length); return tokens } }
    const result = await revokePlan(manager, planRevoke(rows), finished => progress.push(finished))
    expect(calls).toEqual([2, 2])
    expect(progress).toEqual([2, 4])
    expect(result.revoked.size).toBe(4)
    expect(result.failed).toEqual([])
    expect(result.error).toBeUndefined()
  })
  test('a partial batch leaves the rest listed, with the error', async () => {
    const manager = {
      revokePermission: async () => {},
      revokePermissions: async (tokens: any[]) => { if (tokens[0].originator === 'game.example') throw new Error('Storage method createAction failed: Insufficient funds'); return tokens.slice(0, 1) },
    }
    const result = await revokePlan(manager, planRevoke(rows))
    expect(result.revoked.size).toBe(1)
    expect(result.failed.map(row => row.kind)).toEqual(['certificate', 'protocol', 'basket'])
    expect(String((result.error as Error).message)).toMatch(/Insufficient/)
  })
  test('one at a time when the manager has no batch call', async () => {
    const seen: string[] = []
    const manager = { revokePermission: async (t: any) => { seen.push(t.txid); if (t === basket) throw new Error('nope') } }
    const progress: number[] = []
    const result = await revokePlan(manager, planRevoke(rows), finished => progress.push(finished))
    expect(seen).toHaveLength(4)
    expect(progress).toEqual([1, 2, 3, 4])
    expect(result.failed.map(row => row.kind)).toEqual(['basket'])
  })
})

describe('wiring', () => {
  const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')
  test('the page has a route and a palette command', () => {
    expect(read('src/lib/pages/Dashboard/index.tsx')).toContain('<Route path="/dashboard/permissions" component={Permissions} />')
    expect(read('src/lib/components/shell/useGlobalCommands.ts')).toContain("go('/dashboard/permissions')")
  })
  test('lists every app at once (no originator)', () => {
    const hook = read('src/lib/pages/Dashboard/Permissions/usePermissions.ts')
    for (const call of ['listSpendingAuthorizations({})', 'listCertificateAccess()', 'listProtocolPermissions()', 'listBasketAccess()']) expect(hook).toContain(call)
  })

  test('a revoke also forgets, per app, the approvals this page cannot list', () => {
    const rows = [
      { id: 'a.0', app: 'a.example' }, { id: 'a.1', app: 'a.example' }, { id: 'b.0', app: 'b.example' },
    ] as any
    const plan = planRevoke(rows)
    expect(appsRevoked(plan, new Set(['a.1']))).toEqual(['a.example'])
    expect(appsRevoked(plan, new Set())).toEqual([])
    const page = read('src/lib/pages/Dashboard/Permissions/index.tsx')
    expect(page).toMatch(/for \(const app of apps\) forgetRememberedApprovals\(manager, app\)/)
  })

})
