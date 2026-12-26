import { useCallback, useState, useEffect, useSyncExternalStore, useRef } from 'react'
import { createInvitation, issueDraft, quietMs, recentMs, type Reaction, type Source, type Target } from './feedback'

type State = { source: Source; step: 'ask' | 'write' | 'opened'; reaction: Reaction | null; text: string }
export function useFeedback(
  invitation: ReturnType<typeof createInvitation>,
  target: Target,
  version: string,
  platform: string,
  quiet: boolean,
  launch: (url: string) => Promise<void>
) {
  const pending = useSyncExternalStore(invitation.subscribe, invitation.snapshot)
  const [form, setForm] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  const busy = useRef(false)
  const active = useRef(true)
  const idle = useRef(quiet)
  idle.current = quiet

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!pending) return
    const remaining = Math.max(0, pending.at + recentMs - Date.now())
    const timer = setTimeout(() => invitation.expire(pending), remaining)
    return () => clearTimeout(timer)
  }, [invitation, pending])
  useEffect(() => {
    if (!pending || form || !quiet) return
    const timer = setTimeout(async () => {
      if (!idle.current || !(await invitation.claim(pending)) || !active.current || !idle.current) return
      setForm(current => current ?? { source: pending.task, reaction: null, text: '', step: 'ask' })
    }, quietMs)
    return () => clearTimeout(timer)
  }, [invitation, pending, quiet, form])
  useEffect(() => {
    if (!quiet)
      setForm(current =>
        current?.step === 'ask' && !current.reaction && current.source !== 'screenshot' ? null : current
      )
  }, [quiet])
  const open = useCallback(
    (source: 'settings' | 'screenshot') => {
      if (source === 'settings') void invitation.retire()
      setFailed(false)
      setForm(current =>
        current && current.step !== 'ask'
          ? current
          : {
              source,
              step: source === 'settings' ? 'write' : 'ask',
              text: '',
              reaction: null
            }
      )
    },
    [invitation]
  )
  const close = useCallback(() => {
    void invitation.retire()
    setForm(null)
    setFailed(false)
  }, [invitation])
  const write = (reaction: Reaction | null) => {
    void invitation.retire()
    setForm(current => current && { ...current, reaction, step: 'write' })
  }
  const draft = form && issueDraft(target, form.source, form.reaction, form.text, version, platform)
  const submit = async () => {
    if (!draft?.url || !form || busy.current) return
    busy.current = true
    setOpening(true)
    setFailed(false)
    try {
      await launch(draft.url)
      if (active.current) setForm(current => (current === form ? { ...current, step: 'opened' } : current))
    } catch {
      if (active.current) setFailed(true)
    } finally {
      busy.current = false
      if (active.current) setOpening(false)
    }
  }
  return {
    form,
    open,
    close,
    write,
    draft,
    submit,
    failed,
    opening,
    edit(text: string) {
      setFailed(false)
      setForm(current => current && { ...current, text })
    },
    back() {
      setFailed(false)
      setForm(current => current && { ...current, step: current.step === 'opened' ? 'write' : 'ask' })
    }
  }
}
