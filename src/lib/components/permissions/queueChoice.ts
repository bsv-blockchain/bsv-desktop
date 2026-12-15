/**
 * The pure parts of answering queued permission requests, kept apart from React so they
 * can be tested on their own.
 */

/**
 * "Allow all": the queued requests that `matches` the one on screen, always including it,
 * leaving out those already granted and only waiting to be passed through. Empty when the
 * request on screen is not one "Allow all" may cover.
 */
export function allowAllTargets<R extends { requestID: string }> (
  queue: R[],
  granted: ReadonlySet<string>,
  matches: (request: R, active: R) => boolean
): R[] {
  const active = queue[0]
  if (!active || !matches(active, active)) return []
  return queue.filter(r => r === active || (matches(r, active) && !granted.has(r.requestID)))
}

/**
 * Forgets granted ids that are no longer queued (their app went away, a group decision
 * re-queued the list). Request IDs are derived from the request, so a stale id would
 * otherwise pass a later, identical request through without anyone answering it.
 */
export function forgetUnqueued (granted: Set<string>, queue: { requestID: string }[]): void {
  if (!granted.size) return
  const queued = new Set(queue.map(r => r.requestID))
  for (const id of [...granted]) if (!queued.has(id)) granted.delete(id)
}

/**
 * The scope choice in effect for the request on screen: what was picked for that request,
 * else `initial`. A choice never carries over to the next request.
 */
export function scopeFor<K extends string> (chosen: { requestID?: string; scope: K }, requestID: string | undefined, initial: K): K {
  return requestID !== undefined && chosen.requestID === requestID ? chosen.scope : initial
}
