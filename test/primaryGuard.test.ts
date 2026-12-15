/**
 * A double-click on a prompt's approve button cannot answer the next request: for a moment
 * after a request appears its approve button ignores clicks (permissions/primaryGuard.ts), on
 * every prompt through the shared action row.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import { createPrimaryGuard, PRIMARY_GUARD_MS } from '../src/lib/components/permissions/primaryGuard'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib/components', file), 'utf8')

describe('the approve button guard', () => {
  it('ignores clicks for about 600ms after a request appears, then accepts them', () => {
    let now = 1_000
    const guard = createPrimaryGuard(() => now)
    expect(PRIMARY_GUARD_MS).toBe(600)
    expect(guard.blocked()).toBe(false)
    guard.arm()
    expect(guard.blocked()).toBe(true)
    expect(guard.remaining()).toBe(600)
    now += 599
    expect(guard.blocked()).toBe(true)
    now += 1
    expect(guard.blocked()).toBe(false)
    expect(guard.remaining()).toBe(0)
  })

  it('starts over when the next request appears', () => {
    let now = 0
    const guard = createPrimaryGuard(() => now)
    guard.arm()
    now = 500
    guard.arm()
    now = 1_000
    expect(guard.blocked()).toBe(true)
    now = 1_100
    expect(guard.blocked()).toBe(false)
  })

  it('is applied to the primary (and Allow all) button of the shared action row, never to Don\'t allow', () => {
    const sheet = read('permissions/PermissionSheet.tsx')
    expect(sheet).toMatch(/const \{ held, guard \} = usePrimaryGuard\(requestKey\)/)
    expect(sheet).toMatch(/onClick=\{guard\(onPrimary\)\}/)
    expect(sheet).toMatch(/onClick=\{guard\(allowAll\.onClick\)\}/)
    expect(sheet).toMatch(/onClick=\{onDeny\}/)
    // Disabled to the eye and to assistive tech, with the reason, while keeping focus.
    expect(sheet).toMatch(/aria-disabled=\{guarded \|\| undefined\}/)
    expect(sheet).toMatch(/id=\{guardId\} sx=\{visuallyHidden\}>\{t\('perm_primary_guard_reason'\)\}/)
  })

  it('every permission prompt tells the action row which request is on screen', () => {
    expect(read('SpendingAuthorizationHandler/index.tsx')).toMatch(/requestKey=\{currentPerm\.requestID\}/)
    expect(read('ProtocolPermissionHandler/index.tsx')).toMatch(/requestKey=\{currentPerm\.requestID\}/)
    expect(read('BasketAccessHandler/index.tsx')).toMatch(/requestKey=\{requestID\}/)
    expect(read('CertificateAccessHandler/index.tsx')).toMatch(/requestKey=\{requestID\}/)
    expect(read('GroupPermissionHandler/index.tsx')).toMatch(/requestKey=\{requestID \?\? undefined\}/)
    expect(read('CounterpartyPermissionHandler/index.tsx')).toMatch(/requestKey=\{currentRequest\.requestID\}/)
  })
})
