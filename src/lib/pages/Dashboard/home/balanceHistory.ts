/**
 * The balance over the last 30 days, for the small chart on Home's balance card.
 *
 * The wallet keeps no balance history, so it is worked out backwards from today's balance: the
 * balance at the end of a day is today's balance minus the net of every action made after that
 * day. Only actions that moved money count (completed and unproven); failed ones never did, and
 * ones still being sent are left out too. Days are local days (midnight to midnight here).
 *
 * Its limits, by design:
 * - Times come from the BRC-114 time label (activity/useActionTimes.ts). No times at all (a
 *   storage that doesn't know the label): no history, so no chart.
 * - Only the newest actions are loaded. When there are more than that (`totalActions`), nothing
 *   is known before the oldest loaded action's day, so the line starts there instead of drawing
 *   a made-up flat line before it.
 * - An action whose time isn't known takes the time of the nearest newer action that has one
 *   (the list is newest first), or just now when none is newer (a new payment, before the times
 *   are read again). Taking every untimed action as "now" would pile all of them onto today and
 *   draw a flat line at zero that shoots up at the end.
 * - A line with fewer than two changes (flat, or one step) says nothing a sentence doesn't:
 *   `worthDrawing` is false and the chart isn't shown.
 * - A figure below zero (pending money already off the balance, say) is shown as zero.
 * Kept free of React so it can be tested.
 */
import type { WalletAction } from '@bsv/sdk'

export const HISTORY_DAYS = 30

export interface BalancePoint {
  /** local midnight that starts the day (ms) */
  day: number
  /** satoshis at the end of that day (today: now) */
  balance: number
}

export interface BalanceHistory {
  /** oldest first; the last one is today */
  points: BalancePoint[]
  /** last balance minus first */
  change: number
  /** true when the line covers the whole window (not cut short by missing data) */
  full: boolean
  /** how many days the balance changed on (from the day before) */
  steps: number
}

/** Enough to draw: a line that moves on at least two days. One step is a flat line and a cliff. */
export function worthDrawing(history: BalanceHistory | null): history is BalanceHistory {
  return !!history && history.points.length >= 2 && history.steps >= 2
}

/** Only actions that moved money: completed or unproven (sent and mined or waiting for proof). */
export function countsTowardBalance(status: string): boolean {
  return status === 'completed' || status === 'unproven'
}

/** Local midnight of the day `ms` falls in. */
export function startOfLocalDay(ms: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Local midnight `days` days after the day `ms` falls in (DST-safe: by calendar, not 24 h). */
export function addLocalDays(ms: number, days: number): number {
  const date = new Date(ms)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}

export function buildBalanceHistory({ balance, actions, times, totalActions, now = Date.now(), days = HISTORY_DAYS }: {
  balance: number | null
  /** the newest actions, as useWalletOverview gives them (satoshis signed: negative = out) */
  actions: Pick<WalletAction, 'txid' | 'satoshis' | 'status'>[]
  /** when each was made (ms), by txid */
  times: ReadonlyMap<string, number>
  /** how many actions the wallet holds in all (more than `actions.length`: the list is capped) */
  totalActions?: number
  now?: number
  days?: number
}): BalanceHistory | null {
  if (balance === null || !Number.isFinite(balance) || !times.size || days < 2) return null
  const today = startOfLocalDay(now)
  const windowStart = addLocalDays(today, -(days - 1))
  const capped = (totalActions ?? actions.length) > actions.length

  // Money-moving actions with their time (unknown: just now).
  const moves: { time: number; sats: number }[] = []
  let oldestTime = Infinity
  // Newest first: an untimed action is no newer than the timed one before it in the list.
  let newerTime = now
  for (const action of actions) {
    const known = action.txid ? times.get(action.txid) : undefined
    const time = known || Math.min(newerTime, now)
    if (known) newerTime = known
    if (time < oldestTime) oldestTime = time
    if (!countsTowardBalance(action.status) || !action.satoshis) continue
    moves.push({ time, sats: action.satoshis })
  }

  // The first day whose end-of-day balance is known.
  let firstDay = windowStart
  if (capped) {
    if (oldestTime === Infinity) return null
    // Older, unloaded actions all came before the oldest loaded one: its day's end is known, not before.
    firstDay = Math.max(windowStart, startOfLocalDay(oldestTime))
  } else if (actions.length) {
    // Everything is loaded: before the first action the wallet held nothing; start the day before it.
    firstDay = Math.max(windowStart, addLocalDays(oldestTime, -1))
  }
  if (firstDay >= today) return null

  const points: BalancePoint[] = []
  for (let day = firstDay; day <= today; day = addLocalDays(day, 1)) {
    const end = day === today ? Infinity : addLocalDays(day, 1)
    let after = 0
    for (const move of moves) if (move.time >= end) after += move.sats
    points.push({ day, balance: Math.max(0, balance - after) })
  }
  if (points.length < 2) return null
  const steps = points.reduce((count, point, i) => count + (i > 0 && point.balance !== points[i - 1].balance ? 1 : 0), 0)
  return { points, change: points[points.length - 1].balance - points[0].balance, full: firstDay === windowStart, steps }
}

/** Where each point sits in the window: 0 for its first day, `days - 1` for today. */
export function daySlot(day: number, today: number, days = HISTORY_DAYS): number {
  return days - 1 - Math.round((today - day) / 86_400_000)
}

/**
 * The chart's geometry in a `width` × `height` box: points across the window by day (a line cut
 * short starts part-way along), low balances at the bottom; a flat line sits a little below the middle.
 */
export function chartCoords(history: BalanceHistory, width: number, height: number, pad = 4, days = HISTORY_DAYS): { x: number; y: number }[] {
  const { points } = history
  const today = points[points.length - 1].day
  const values = points.map(p => p.balance)
  const min = Math.min(...values), max = Math.max(...values)
  return points.map(p => ({
    x: (daySlot(p.day, today, days) / (days - 1)) * width,
    y: max === min ? height * 0.6 : pad + (1 - (p.balance - min) / (max - min)) * (height - 2 * pad),
  }))
}

/**
 * A smooth SVG path through the points that never overshoots them (monotone cubic,
 * Fritsch–Carlson): a balance that stays flat draws flat, and the curve never dips below a low.
 */
export function smoothPath(pts: { x: number; y: number }[]): string {
  const n = pts.length
  if (n < 2) return n ? `M${pts[0].x},${pts[0].y}` : ''
  const dx: number[] = [], m: number[] = []
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1].x - pts[i].x; m[i] = dx[i] ? (pts[i + 1].y - pts[i].y) / dx[i] : 0 }
  const tangent: number[] = new Array(n)
  tangent[0] = m[0]; tangent[n - 1] = m[n - 2]
  for (let i = 1; i < n - 1; i++) tangent[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue }
    const a = tangent[i] / m[i], b = tangent[i + 1] / m[i], s = a * a + b * b
    if (s > 9) { const k = 3 / Math.sqrt(s); tangent[i] = k * a * m[i]; tangent[i + 1] = k * b * m[i] }
  }
  const r = (v: number) => Math.round(v * 100) / 100
  let d = `M${r(pts[0].x)},${r(pts[0].y)}`
  for (let i = 0; i < n - 1; i++) {
    const third = dx[i] / 3
    d += `C${r(pts[i].x + third)},${r(pts[i].y + tangent[i] * third)},${r(pts[i + 1].x - third)},${r(pts[i + 1].y - tangent[i + 1] * third)},${r(pts[i + 1].x)},${r(pts[i + 1].y)}`
  }
  return d
}
