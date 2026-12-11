/**
 * "Confirm it's you": a small sheet that asks for this computer's password (or Touch ID when it's
 * on) before something secret is shown or something can't be undone (services/reauth.ts has the
 * rules). Also used by Settings to turn Touch ID on after setup, with its own `submit`.
 *
 * Keyboard and screen readers: the sheet traps focus (BottomSheet), the password field or the
 * Touch ID button takes it, Enter confirms, Escape cancels, and a wrong password is announced
 * and tied to the field.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Alert, Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import BottomSheet from './BottomSheet'
import { FingerPrintOutlineIcon } from './icons'
import { biometricPlatform } from '../utils/lockScreen'
import { ensureReauthClearing, reauthErrorKey, reauthMemory, reauthPlan } from '../services/reauth'

type VaultResult = { ok: true } | { ok: false; error: string }
/** The vault's words when it said no (strict null checks are off, so `ok` doesn't narrow). */
const failure = (result: VaultResult) => (result as { error?: string }).error || ''

function vaultApi() {
  return typeof window === 'undefined' ? undefined : (window as any).electronAPI?.vault as Window['electronAPI']['vault'] | undefined
}

/** "Touch ID", "Windows Hello" or "Fingerprint or face unlock", in the reader's language. */
export function useBiometricName(): string {
  const { t } = useTranslation()
  return t(`sec_item_bio_${biometricPlatform()}`)
}

export interface ReauthSheetProps {
  open: boolean
  onClose: () => void
  /** the password (or Touch ID) checked out */
  onConfirmed: () => void
  /** what is about to happen ("Show your recovery phrase") */
  title: ReactNode
  /** the line under the title; defaults to the password (or Touch ID) ask */
  description?: ReactNode
  /** offer Touch ID first */
  biometrics?: boolean
  /** what the password is checked with; defaults to the vault's verify-only check */
  submit?: (password: string) => Promise<VaultResult>
  /** the confirm button's words; defaults to Continue */
  submitLabel?: string
  /** maps a failed `submit` to words; defaults to the verify wording */
  describeError?: (error: string) => string
}

export default function ReauthSheet({ open, onClose, onConfirmed, title, description, biometrics = false, submit, submitLabel, describeError }: ReauthSheetProps) {
  const { t } = useTranslation()
  const bioName = useBiometricName()
  const errorId = useId()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'password' | 'biometrics' | null>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const autoPrompted = useRef(false)

  const words = useCallback((message: string, via: 'password' | 'biometrics') => {
    const { key, seconds } = reauthErrorKey(message, via)
    return t(key, { seconds, name: bioName })
  }, [t, bioName])

  // Each time it opens: empty, and Touch ID may open by itself once.
  useEffect(() => {
    if (open) { setPassword(''); setError(''); setBusy(null); autoPrompted.current = false }
  }, [open])

  const tryBiometrics = useCallback(async () => {
    const api = vaultApi()
    if (!api || busy) return
    setBusy('biometrics')
    setError('')
    try {
      const result = await api.verifyBiometrics()
      if (result.ok) { setBusy(null); onConfirmed(); return }
      setError(words(failure(result), 'biometrics'))
    } catch {
      setError(t('reauth_bio_failed', { name: bioName }))
    }
    setBusy(null)
    // Back to the password, for whoever would rather type it.
    requestAnimationFrame(() => passwordRef.current?.focus())
  }, [busy, onConfirmed, words, t, bioName])

  // Like the lock screen: with Touch ID on, its prompt opens by itself once.
  useEffect(() => {
    if (!open || !biometrics || submit || autoPrompted.current) return
    autoPrompted.current = true
    void tryBiometrics()
  }, [open, biometrics, submit, tryBiometrics])

  const confirm = async (event?: FormEvent) => {
    event?.preventDefault()
    if (busy || !password) return
    setBusy('password')
    setError('')
    try {
      const check = submit ?? ((value: string) => vaultApi()?.verifyPassphrase(value) ?? Promise.resolve<VaultResult>({ ok: false, error: '' }))
      const result = await check(password)
      if (result.ok) { setBusy(null); setPassword(''); onConfirmed(); return }
      setError(describeError ? describeError(failure(result)) : words(failure(result), 'password'))
    } catch {
      setError(t('reauth_failed'))
    }
    setBusy(null)
    setPassword('')
    requestAnimationFrame(() => passwordRef.current?.focus())
  }

  const showBio = biometrics && !submit
  const formId = `${errorId}-form`
  return <BottomSheet
    open={open}
    onClose={onClose}
    title={title}
    description={description ?? (showBio ? t('reauth_body_bio', { name: bioName }) : t('reauth_body'))}
    width="xs"
    busy={busy !== null}
    // Above a dialog that asked for it (Remove wallet).
    DialogProps={{ sx: { zIndex: z => z.zIndex.modal + 10 } }}
    actions={<Stack direction="row" gap={1} sx={{ width: '100%' }}>
      <Button size="large" variant="outlined" onClick={onClose} disabled={busy !== null} sx={{ flex: '1 1 0' }}>{t('sec_check_cancel')}</Button>
      <Button size="large" variant="contained" type="submit" form={formId} disabled={!password || busy !== null} aria-busy={busy === 'password'} sx={{ flex: '1 1 0' }}>
        {busy === 'password' ? <><CircularProgress size={16} color="inherit" aria-hidden="true" sx={{ mr: 1 }} />{t('settings_v2_checking')}</> : submitLabel ?? t('reauth_continue')}
      </Button>
    </Stack>}
  >
    <Stack component="form" id={formId} onSubmit={confirm} noValidate spacing={2} sx={{ pt: 1 }}>
      {showBio && <>
        <Button variant="contained" size="large" autoFocus onClick={() => void tryBiometrics()} disabled={busy !== null} aria-busy={busy === 'biometrics'}
          startIcon={busy === 'biometrics' ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : <FingerPrintOutlineIcon aria-hidden="true" />}>
          {t('reauth_use_bio', { name: bioName })}
        </Button>
        <Stack direction="row" alignItems="center" gap={1.5} role="separator" aria-label={t('vault_gate_or_password')}>
          <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
          <Typography aria-hidden="true" variant="caption" color="text.secondary">{t('vault_gate_or_password')}</Typography>
          <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
        </Stack>
      </>}
      <TextField
        inputRef={passwordRef}
        label={t('vault_gate_password_label')}
        type="password"
        value={password}
        onChange={event => setPassword(event.target.value)}
        fullWidth
        autoFocus={!showBio}
        autoComplete="current-password"
        disabled={busy !== null}
        error={!!error}
        inputProps={{ 'aria-describedby': error ? errorId : undefined, 'aria-invalid': !!error }}
      />
      {/* Announced as it appears, and tied to the field. */}
      <Box aria-live="assertive" aria-atomic="true">{error && <Alert id={errorId} severity="error" role="none">{error}</Alert>}</Box>
    </Stack>
  </BottomSheet>
}

/**
 * Asks before `action` unless the person confirmed in the last five minutes, or this computer has
 * no device password. Render `sheet` once in the component.
 *
 *   const reauth = useReauth()
 *   <Button onClick={() => reauth.run(t('sec2_show_phrase'), () => setRevealed(true))}>…
 *   {reauth.sheet}
 */
export function useReauth() {
  const [request, setRequest] = useState<{ title: string; biometrics: boolean } | null>(null)
  const pending = useRef<(() => void | Promise<void>) | null>(null)

  const run = useCallback(async (title: string, action: () => void | Promise<void>) => {
    ensureReauthClearing()
    if (reauthMemory.isFresh()) { await action(); return }
    const api = vaultApi()
    let plan = reauthPlan(null)
    if (api) {
      // A status that can't be read still asks (the password check will say what's wrong).
      try { plan = reauthPlan(await api.status()) } catch { plan = { ask: true, biometrics: false } }
    }
    if (!plan.ask) { await action(); return }
    pending.current = action
    setRequest({ title, biometrics: plan.biometrics })
  }, [])

  // The title stays while the sheet slides away.
  const lastTitle = useRef('')
  if (request) lastTitle.current = request.title
  const close = useCallback(() => { pending.current = null; setRequest(null) }, [])
  const confirmed = useCallback(() => {
    reauthMemory.confirm()
    const action = pending.current
    pending.current = null
    setRequest(null)
    if (action) void Promise.resolve(action()).catch(() => { /* the action reports its own errors */ })
  }, [])

  const sheet = <ReauthSheet open={request !== null} onClose={close} onConfirmed={confirmed} title={request?.title ?? lastTitle.current} biometrics={request?.biometrics} />
  return { run, sheet }
}
