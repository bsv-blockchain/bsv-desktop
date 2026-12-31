import { describe, expect, it } from 'vitest'
import { appPermissionTokens, disconnectApp, disconnectApps, originatorOf, type PermissionsRevoker } from '../src/lib/pages/Dashboard/Apps/disconnectApps'
import { removeRecentApps } from '../src/lib/pages/Dashboard/Apps/getApps'

const token = (txid: string, outputIndex = 0, extra: Record<string, unknown> = {}) => ({ txid, outputIndex, tx: [], outputScript: '', satoshis: 1, originator: 'app.example', expiry: 0, ...extra }) as any

/** A permissions manager that only records what it is asked. */
function fakeManager(held: Record<string, any[]>, { batch = true, failing = new Set<string>() }: { batch?: boolean; failing?: Set<string> } = {}) {
  const asked: string[] = []
  const revokedOne: string[] = []
  const manager: PermissionsRevoker & { asked: string[]; revokedOne: string[] } = {
    asked, revokedOne,
    listProtocolPermissions: async ({ originator }) => { asked.push(`protocol ${originator}`); return held.protocol ?? [] },
    listBasketAccess: async ({ originator }) => { asked.push(`basket ${originator}`); return held.basket ?? [] },
    listCertificateAccess: async ({ originator }) => { asked.push(`certificate ${originator}`); return held.certificate ?? [] },
    listSpendingAuthorizations: async ({ originator }) => { asked.push(`spending ${originator}`); return held.spending ?? [] },
    revokePermission: async t => { if (failing.has(t.txid)) throw new Error('nope'); revokedOne.push(t.txid) },
    ...(batch ? { revokePermissions: async (tokens: any[]) => tokens.filter(t => !failing.has(t.txid)) } : {}),
  }
  return manager
}

describe('disconnect unused apps: what gets revoked', () => {
  it('asks for every kind of permission the Manage access page shows, by bare domain, each token once', async () => {
    const shared = token('shared')
    const manager = fakeManager({ protocol: [token('p1'), shared], basket: [shared, token('b1')], certificate: [token('c1')], spending: [token('s1', 0, { authorizedAmount: 1000 })] })
    const tokens = await appPermissionTokens(manager, 'https://app.example/')
    expect(tokens.map(t => t.txid)).toEqual(['p1', 'shared', 'b1', 'c1', 's1'])
    expect(manager.asked.sort()).toEqual(['basket app.example', 'certificate app.example', 'protocol app.example', 'spending app.example'])
    expect(originatorOf('http://localhost:8080')).toBe('localhost:8080')
  })

  it('revokes in a batch where the manager can, and is done only when every token went', async () => {
    const manager = fakeManager({ protocol: [token('p1')], spending: [token('s1')] })
    expect(await disconnectApp(manager, 'app.example')).toMatchObject({ found: 2, done: true })
    expect(manager.revokedOne).toEqual([])
    const partial = fakeManager({ protocol: [token('p1'), token('p2')] }, { failing: new Set(['p2']) })
    const result = await disconnectApp(partial, 'app.example')
    expect(result.done).toBe(false)
    expect(result.revoked.map(t => t.txid)).toEqual(['p1'])
  })

  it('does not silently split a request into several paid transactions', async () => {
    const manager = fakeManager({ protocol: [token('p1'), token('p2'), token('p3')] }, { batch: false, failing: new Set(['p2']) })
    const result = await disconnectApp(manager, 'app.example')
    expect(manager.revokedOne).toEqual([])
    expect(result).toMatchObject({ found: 3, done: false })
  })

  it('counts an app holding nothing as done, and one it couldn\'t look at as not done (nothing revoked)', async () => {
    expect(await disconnectApp(fakeManager({}), 'empty.example')).toMatchObject({ found: 0, done: true })
    const broken = fakeManager({ protocol: [token('p1')] })
    broken.listBasketAccess = async () => { throw new Error('offline') }
    expect(await disconnectApp(broken, 'app.example')).toMatchObject({ found: 0, revoked: [], done: false })
    expect(broken.revokedOne).toEqual([])
  })

  it('goes app by app and reports progress', async () => {
    const progress: string[] = []
    const matching = fakeManager({})
    matching.listProtocolPermissions = async ({ originator }) => [token('p1', 0, { originator })]
    const results = await disconnectApps(matching, ['a.example', 'b.example'], (finished, total) => progress.push(`${finished}/${total}`))
    expect(results.map(result => result.domain)).toEqual(['a.example', 'b.example'])
    expect(progress).toEqual(['1/2', '2/2'])
  })
})

describe('disconnect unused apps: leaving the Connected list', () => {
  const memory = (initial: unknown) => {
    const data = new Map<string, string>([['brc100_recent_apps_profile', JSON.stringify(initial)]])
    return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, data }
  }
  it('drops the disconnected apps and keeps the rest in order', () => {
    const storage = memory({ apps: [{ name: 'A', domain: 'a.example', timestamp: 3 }, { name: 'B', domain: 'b.example', timestamp: 2, isPinned: true }, { name: 'C', domain: 'c.example', timestamp: 1 }] })
    const kept = removeRecentApps('profile', ['https://b.example', 'c.example'], storage)
    expect(kept?.map(app => app.domain)).toEqual(['a.example'])
    expect(JSON.parse(storage.data.get('brc100_recent_apps_profile')!).apps).toHaveLength(1)
  })
  it('reports a failure instead of throwing', () => {
    expect(removeRecentApps('profile', ['a'], undefined)).toBeNull()
    expect(removeRecentApps('profile', ['a'], { getItem: () => '{bad json', setItem: () => {} })).toBeNull()
  })
})
