/**
 * Answering queued permission requests: "Allow all N from this site" and the spending
 * prompt's scope choice (src/lib/components/permissions/queueChoice.ts).
 */
import { describe, expect, it } from 'vitest'
import { allowAllTargets, forgetUnqueued, scopeFor } from '../src/lib/components/permissions/queueChoice'

type R = { requestID: string; originator: string; brc29?: boolean }
const sameSite = (r: R, active: R) => r.originator === active.originator && !r.brc29

describe('allowAllTargets', () => {
  it('covers the same site only, always including the request on screen', () => {
    const queue: R[] = [
      { requestID: 'a', originator: 'x.com' },
      { requestID: 'b', originator: 'y.com' },
      { requestID: 'c', originator: 'x.com' },
      { requestID: 'd', originator: 'x.com', brc29: true },
    ]
    expect(allowAllTargets(queue, new Set(), sameSite).map(r => r.requestID)).toEqual(['a', 'c'])
  })

  it('offers nothing when the request on screen may not be covered', () => {
    const queue: R[] = [
      { requestID: 'a', originator: 'x.com', brc29: true },
      { requestID: 'b', originator: 'x.com' },
    ]
    expect(allowAllTargets(queue, new Set(), sameSite)).toEqual([])
    expect(allowAllTargets([], new Set(), sameSite)).toEqual([])
  })

  it('does not count requests already granted and waiting to be passed through', () => {
    const queue: R[] = [
      { requestID: 'a', originator: 'x.com' },
      { requestID: 'b', originator: 'x.com' },
      { requestID: 'c', originator: 'x.com' },
    ]
    expect(allowAllTargets(queue, new Set(['b']), sameSite).map(r => r.requestID)).toEqual(['a', 'c'])
  })
})

describe('forgetUnqueued', () => {
  it('forgets granted ids that left the queue, so a later identical request is still asked', () => {
    const granted = new Set(['proto:x.com:K', 'proto:x.com:L'])
    forgetUnqueued(granted, [{ requestID: 'proto:x.com:L' }])
    expect([...granted]).toEqual(['proto:x.com:L'])
  })
})

describe('scopeFor', () => {
  it('starts every request on the initial (one-time) scope', () => {
    expect(scopeFor({ scope: 'once' }, 'spend:1', 'once')).toBe('once')
  })

  it('keeps a choice with the request it was made for and never carries it to the next one', () => {
    const chosen = { requestID: 'spend:1', scope: 'monthly' as const }
    expect(scopeFor<'once' | 'monthly'>(chosen, 'spend:1', 'once')).toBe('monthly')
    expect(scopeFor<'once' | 'monthly'>(chosen, 'spend:2', 'once')).toBe('once')
    expect(scopeFor<'once' | 'monthly'>(chosen, undefined, 'once')).toBe('once')
  })
})
