/**
 * Review fixes on the trust, identity and access pages: Undo for a removed trusted provider puts it
 * back where it was, even after other removals; identity reads don't leak across profiles; an
 * unknown counterparty keeps its placeholder; the wallet screen shows one load failure, not two.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { restoreRemovedCertifier } from '../src/lib/pages/Dashboard/Trust/certifier'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf8')

/** Remove `entity` from `list` the way TrustedEntity does, returning the undo. */
function remove<T>(state: { list: T[] }, entity: T) {
  const before = state.list
  state.list = state.list.filter(e => e !== entity)
  return () => { state.list = restoreRemovedCertifier(state.list, before, entity) }
}

describe('undo for removing a trusted provider', () => {
  const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(name => ({ name }))

  it('restores the same provider at its old place', () => {
    const state = { list: [A, B, C] }
    const undo = remove(state, B)
    expect(state.list).toEqual([A, C])
    undo()
    expect(state.list).toEqual([A, B, C])
    expect(state.list[1]).toBe(B)
  })

  it('keeps the order when several removals are undone, in either order', () => {
    let state = { list: [A, B, C, D] }
    let undoA = remove(state, A), undoB = remove(state, B)
    undoA(); undoB()
    expect(state.list).toEqual([A, B, C, D])

    state = { list: [A, B, C, D] }
    undoA = remove(state, A); undoB = remove(state, B)
    undoB(); undoA()
    expect(state.list).toEqual([A, B, C, D])

    state = { list: [A, B, C, D] }
    const undoD = remove(state, D), undoC = remove(state, C)
    undoD(); undoC()
    expect(state.list).toEqual([A, B, C, D])
  })

  it('does nothing when the provider is already back (no duplicate)', () => {
    const state = { list: [A, B] }
    const undo = remove(state, A)
    undo(); undo()
    expect(state.list).toEqual([A, B])
  })

  it('is wired into the remove button', () => {
    const source = read('pages/Dashboard/Trust/TrustedEntity.tsx')
    expect(source).toMatch(/undo: \(\) => setTrustedEntities\(old => restoreRemovedCertifier\(old, before, entity\)\)/)
  })
})

describe('page loads', () => {
  it('My identity: reads for a profile that was left change nothing, and another profile never shows these certificates', () => {
    const source = read('pages/Dashboard/MyIdentity/index.tsx')
    expect(source).toMatch(/setCertificates\(cachedProvenCerts \? JSON\.parse\(cachedProvenCerts\) : \[\]\)/)
    expect(source).toMatch(/return \(\) => \{ alive = false \}/)
    expect(source).toMatch(/if \(alive\) setCertsLoading\(false\)/)
  })

  it('an unknown counterparty keeps its placeholder identity', () => {
    expect(read('pages/Dashboard/CounterpartyAccess/index.tsx')).toMatch(/\} else \{\s+setIdentity\(identity\);/)
  })

  it('the wallet screen shows one alert when nothing loaded', () => {
    expect(read('pages/Dashboard/WalletHome.tsx')).toMatch(/\{error && !activityFailed && <Alert severity="error"/)
  })
})
