/** The time now, again every `everyMs` (for "Last reply 5 min ago" that stays true while you look). */
import { useEffect, useState } from 'react'

export function useNow (everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(timer)
  }, [everyMs])
  return now
}
