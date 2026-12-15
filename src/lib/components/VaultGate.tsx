/**
 * Cold-start gate: unlock or enroll the vault before the wallet tree runs.
 *
 * - hasVault && locked → Unlock (biometrics and/or passphrase)
 * - needsMigration → Enroll (migrate v1 secrets.dat)
 * - vault-needs-enroll event (first secret write) → Enroll
 * - otherwise → children
 *
 * Laid out like the first-run welcome (canvas gradient, wordmark row, a centred column).
 * VaultGate mounts above the wallet tree (and often before AppThemeProvider), so it carries
 * its own ThemeProvider using the same palette tokens as Theme.tsx.
 *
 * Biometrics come first: with biometrics enrolled the prompt opens once by itself, like
 * 1Password: on a cold start when the window is shown and focused, and after the idle timer or
 * the computer sleeping or locking when the person comes back. Not after the person locked the
 * app themselves, and never again after a cancel or a failure (shell/biometricAutoPrompt.ts).
 *
 * A forgotten device password has a way out: reset this computer's lock and restore the
 * wallet with its recovery phrase (services/resetLockedDevice.ts), behind a confirmation.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  CircularProgress,
  CssBaseline,
  FormControlLabel,
  IconButton,
  InputAdornment,
  ListItemIcon,
  Menu,
  MenuItem,
  Modal,
  Stack,
  TextField,
  ThemeProvider,
  Typography,
  createTheme,
  useMediaQuery,
} from '@mui/material'
import type { PaletteMode } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { keyframes } from '@emotion/react'
import packageJson from '../../../package.json'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import WalletAvatar from './WalletAvatar'
import { dragRegion } from './shell/windowChrome'
import { LOCK_WALLET_EVENT, askProfilesAfterUnlock, readLockScreenHasProfiles, type LockWalletDetail } from './shell/autoLock'
import { lockReasonFor, rememberLockReason, shouldAutoPromptBiometrics, takeLockReason, type LockReason, type LockRequest } from './shell/biometricAutoPrompt'

import AppLogo from './AppLogo'
import BottomSheet from './BottomSheet'
import { LockArt } from './art/LockArt'
import * as secrets from '../services/secrets'
import { resetForgottenDevicePassword } from '../services/resetLockedDevice'
import { biometricPlatform, passwordStrength, rateLimitSeconds, type PasswordStrength } from '../utils/lockScreen'
import { createAppTheme } from './Theme'
import { ArrowForwardIcon, KeyOutlineIcon, CheckmarkCircleIcon, CheckmarkIcon, ChevronDownIcon, EllipseOutlineIcon, EyeOffOutlineIcon, EyeOutlineIcon, FingerPrintOutlineIcon, WarningOutlineIcon } from './icons'
import DriftBackground from './art/DriftBackground'
import { ExplainerPanel } from '../pages/Greeter/GreeterLayout'

type Mode = 'loading' | 'ready' | 'unlock' | 'enroll'

interface Props {
  children: React.ReactNode
  onReady?: () => void
  appName?: string
}

/** Written by the app when a wallet opens, so the lock screen can say which wallet it is. */
const PROFILE_NAME_KEY = 'lockScreenProfileName'
const INCORRECT_PASSWORD = 'Incorrect device password. Try again.'
const NETWORK_NAMES: Record<string, string> = { test: 'Testnet', ttn: 'TeraTestNet', tstn: 'TSTN' }
const ERROR_ID = 'vault-gate-error'
const CAPS_ID = 'vault-gate-caps'
const TITLE_ID = 'vault-gate-title'
const BODY_ID = 'vault-gate-body'

/** A short horizontal shake for a wrong password (skipped under reduced motion). */
const shake = keyframes`
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-8px); }
  40% { transform: translateX(7px); }
  60% { transform: translateX(-5px); }
  80% { transform: translateX(3px); }
`

/**
 * The app theme (same colour and type as everywhere else; see createAppTheme), with the
 * unlock screen's own rounder corners: its `sx` radii are written against a 12px base.
 */
function buildVaultTheme(mode: PaletteMode) {
  return createTheme(createAppTheme(mode), {
    shape: { borderRadius: 12 },
    components: {
      MuiButton: { styleOverrides: { root: { borderRadius: 12, boxShadow: 'none', '&:hover': { boxShadow: 'none' } } } },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 12 } } },
    },
  })
}

function resolveMode(prefersDark: boolean): PaletteMode {
  try {
    const cached = localStorage.getItem('userTheme')
    if (cached === 'light' || cached === 'dark') return cached
  } catch {
    // ignore
  }
  return prefersDark ? 'dark' : 'light'
}

function readProfileName(): string {
  try {
    return (localStorage.getItem(PROFILE_NAME_KEY) || '').trim()
  } catch {
    return ''
  }
}

/** The window is on screen and has focus. */
function isWindowActive(): boolean {
  try { return document.visibilityState === 'visible' && document.hasFocus() } catch { return false }
}

/** the app version that last unlocked here: a different one means the app was updated */
const LAST_UNLOCKED_VERSION_KEY = 'bsv-last-unlocked-version'

/**
 * The password fields' pill: text and label set in from the round ends, hidden characters as
 * bigger dots a little apart (the same height either way), and the label fading out once
 * something is typed (it stays the field's name for screen readers).
 */
const pillFieldSx = (filled: boolean) => ({
  '& .MuiOutlinedInput-input': { height: 28, boxSizing: 'content-box' },
  '& input[type="password"]:not(:placeholder-shown)': { fontSize: 22, letterSpacing: '0.18em', lineHeight: '28px' },
  '& .MuiOutlinedInput-root': { borderRadius: 999, paddingLeft: '8px', paddingRight: '14px' },
  '& .MuiOutlinedInput-notchedOutline': { borderRadius: 999 },
  '& .MuiInputLabel-root': { left: 8, transition: 'opacity 150ms, transform 200ms', ...(filled && { opacity: 0 }) },
}) as const

const VaultGate: React.FC<Props> = ({ children, onReady, appName = 'BSV Browser' }) => {
  const { t } = useTranslation()
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)')
  const mode = useMemo(() => resolveMode(prefersDark), [prefersDark])
  const theme = useMemo(() => buildVaultTheme(mode), [mode])
  const platform = useMemo(() => biometricPlatform(), [])

  const [gateMode, setGateMode] = useState<Mode>('loading')
  const [status, setStatus] = useState<secrets.VaultStatus | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [enableBio, setEnableBio] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [bioBusy, setBioBusy] = useState(false)
  const [showPass, setShowPass] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [shaking, setShaking] = useState(false)
  // Rate limit: Unlock stays off until this time, counting down once a second.
  const [lockedUntil, setLockedUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  // Which wallet this is: the saved profile name and the network from the boot config.
  const [profileName, setProfileName] = useState('')
  const [boot, setBoot] = useState<{ loginType?: string; network?: string } | null>(null)
  // The forgotten-password sheet
  const [resetOpen, setResetOpen] = useState(false)
  const [resetConfirmed, setResetConfirmed] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)

  const passwordRef = useRef<HTMLInputElement>(null)
  // The biometric prompt opens by itself at most once per lock screen, and never after the user locked.
  const autoPrompted = useRef(false)
  // Why the vault locked: handed over by the page that locked (it reloads), null on a cold start.
  const [lockReason, setLockReason] = useState<LockReason | null>(() => takeLockReason())
  // The last lock asked for with a reason (idle timer, system sleep or lock), to tell a lock that
  // lands now apart from one the person asked for.
  const lastLockRequest = useRef<LockRequest | null>(null)
  // The window is on screen and focused; the person came back since the lock (focus, wake, pointer).
  const [windowActive, setWindowActive] = useState(() => isWindowActive())
  const [returned, setReturned] = useState(false)
  const shakeTimer = useRef<ReturnType<typeof setTimeout>>()

  const finishReady = useCallback(async () => {
    await secrets.rehydrate()
    setGateMode('ready')
    onReady?.()
  }, [onReady])

  const refresh = useCallback(async () => {
    try {
      const s = await secrets.vaultStatus()
      setStatus(s)
      if (s.needsMigration) {
        setGateMode('enroll')
        setEnableBio(s.biometricsAvailable)
      } else if (s.hasVault && s.locked) {
        setGateMode('unlock')
        setEnableBio(s.biometricsAvailable && s.methods.includes('se'))
      } else {
        if (!s.hasVault) {
          await secrets.hydrate()
          setGateMode('ready')
          onReady?.()
        } else {
          await finishReady()
        }
      }
    } catch (err: any) {
      console.error('[VaultGate] status failed:', err)
      setError(err?.message || t('vault_gate_status_failed'))
      setGateMode('unlock')
    }
  }, [finishReady, onReady, t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onNeedsEnroll = () => {
      setGateMode((m) => (m === 'ready' ? 'enroll' : m))
      setError(null)
    }
    const onLockRequested = (event: Event) => {
      const detail = (event as CustomEvent<LockWalletDetail>).detail
      lastLockRequest.current = { reason: detail?.reason || (detail?.auto ? 'idle' : 'user'), at: Date.now() }
    }
    const onLocked = () => {
      // Locked: show unlock, never re-enroll. The person locked it (or logged out): don't open
      // the biometric prompt by itself; they're right here and chose to lock. The idle timer or
      // the computer sleeping: open it when they come back. Locking reloads the window, so the
      // reason goes to the next page too.
      const reason = lockReasonFor(lastLockRequest.current, Date.now())
      lastLockRequest.current = null
      rememberLockReason(reason)
      setLockReason(reason)
      setReturned(false)
      autoPrompted.current = reason === 'user'
      setPassphrase('')
      setConfirm('')
      setError(null)
      setGateMode('unlock')
      void secrets.vaultStatus().then((s) => {
        setStatus(s)
        setEnableBio(s.biometricsAvailable && s.methods.includes('se'))
        // If vault was destroyed somehow, fall back to enroll only when truly missing.
        if (!s.hasVault) {
          setGateMode(s.needsMigration ? 'enroll' : 'ready')
        }
      })
    }
    window.addEventListener('vault-needs-enroll', onNeedsEnroll)
    window.addEventListener('vault-locked', onLocked)
    window.addEventListener(LOCK_WALLET_EVENT, onLockRequested)
    return () => {
      window.removeEventListener('vault-needs-enroll', onNeedsEnroll)
      window.removeEventListener('vault-locked', onLocked)
      window.removeEventListener(LOCK_WALLET_EVENT, onLockRequested)
    }
  }, [])

  const isEnroll = gateMode === 'enroll'
  const [otherProfile, setOtherProfile] = useState(false)
  // Whether this wallet has more than one profile (remembered by the profile menu when it was last open).
  const [hasProfiles, setHasProfiles] = useState(() => readLockScreenHasProfiles())
  const [profileMenu, setProfileMenu] = useState<HTMLElement | null>(null)
  const chooseOtherProfile = (next: boolean) => { setOtherProfile(next); askProfilesAfterUnlock(next); setProfileMenu(null) }
  const isUnlock = gateMode === 'unlock'
  /**
   * After an update on a Mac, macOS may ask whether BSV Browser can use its saved key (the
   * keychain's "Safe Storage" item). Said before it happens, on the unlock screen, only then.
   */
  const [updatedSinceUnlock] = useState(() => {
    try {
      const last = localStorage.getItem(LAST_UNLOCKED_VERSION_KEY)
      return /Mac/i.test(navigator.platform) && !!last && last !== packageJson.version
    } catch { return false }
  })
  useEffect(() => {
    if (gateMode !== 'ready') return
    try { localStorage.setItem(LAST_UNLOCKED_VERSION_KEY, packageJson.version) } catch { /* the note may show again; harmless */ }
  }, [gateMode])
  const showGate = isEnroll || isUnlock || gateMode === 'loading'
  const showBioUnlock =
    isUnlock &&
    !!status?.biometricsAvailable &&
    !!status?.methods?.includes('se')

  // Which wallet: read each time the unlock screen appears (the app keeps the name current).
  useEffect(() => {
    if (!isUnlock) return
    setProfileName(readProfileName())
    setHasProfiles(readLockScreenHasProfiles())
    let live = true
    void Promise.resolve(window.electronAPI?.bootConfig?.get?.())
      .then((config) => { if (live) setBoot(config || null) })
      .catch(() => {})
    return () => { live = false }
  }, [isUnlock])

  // Caps Lock: keyboard and pointer events both carry the modifier state, so the warning is
  // right as soon as the field is clicked or tabbed into, not only after a keystroke.
  useEffect(() => {
    if (!showGate) return
    const read = (event: KeyboardEvent | MouseEvent) => {
      if (typeof event.getModifierState === 'function') setCapsLock(event.getModifierState('CapsLock'))
    }
    window.addEventListener('keydown', read, true)
    window.addEventListener('keyup', read, true)
    window.addEventListener('mousedown', read, true)
    return () => {
      window.removeEventListener('keydown', read, true)
      window.removeEventListener('keyup', read, true)
      window.removeEventListener('mousedown', read, true)
    }
  }, [showGate])

  // Rate-limit countdown
  const waitSeconds = lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0
  useEffect(() => {
    if (!lockedUntil) return
    const timer = setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= lockedUntil) {
        setLockedUntil(0)
        setError(null)
      }
    }, 250)
    return () => clearInterval(timer)
  }, [lockedUntil])

  useEffect(() => () => clearTimeout(shakeTimer.current), [])

  /** Show a vault error: a rate limit counts down, a wrong password shakes and selects the field. */
  const showVaultError = useCallback((message: string, { fromPassword }: { fromPassword: boolean }) => {
    const seconds = rateLimitSeconds(message)
    if (seconds != null) {
      const current = Date.now()
      setNow(current)
      setLockedUntil(current + seconds * 1000)
      setError(null)
      return
    }
    if (message === INCORRECT_PASSWORD) {
      setError(t('vault_gate_wrong_password'))
    } else {
      setError(message)
    }
    if (fromPassword) {
      clearTimeout(shakeTimer.current)
      setShaking(true)
      shakeTimer.current = setTimeout(() => setShaking(false), 320)
      requestAnimationFrame(() => {
        passwordRef.current?.focus()
        passwordRef.current?.select()
      })
    }
  }, [t])

  const handleUnlockPassphrase = async () => {
    if (busy || waitSeconds > 0 || !passphrase) return
    setBusy(true)
    setError(null)
    try {
      const r = await secrets.unlockWithPassphrase(passphrase)
      if (r.ok === false) {
        showVaultError(r.error, { fromPassword: true })
        return
      }
      setPassphrase('')
      await finishReady()
    } catch (err: any) {
      setError(err?.message || t('vault_gate_error_unlock'))
    } finally {
      setBusy(false)
    }
  }

  // The lock screen's own Touch ID unlock is running (it finishes by itself; see the tray unlock below).
  const ownBioUnlock = useRef(false)
  const handleUnlockBiometrics = useCallback(async () => {
    ownBioUnlock.current = true
    setBusy(true)
    setBioBusy(true)
    setError(null)
    try {
      const r = await secrets.unlockWithBiometrics()
      if (r.ok === false) {
        showVaultError(r.error, { fromPassword: false })
        return
      }
      await finishReady()
    } catch (err: any) {
      setError(err?.message || t('vault_gate_error_bio'))
    } finally {
      ownBioUnlock.current = false
      setBusy(false)
      setBioBusy(false)
    }
  }, [finishReady, showVaultError, t])

  // Unlocked with Touch ID from the tray menu (electron/trayUnlock.ts): main already ran the same
  // biometric unlock; finish here as after the Touch ID button. No prompt of our own after it.
  const gateModeRef = useRef(gateMode)
  gateModeRef.current = gateMode
  const finishingExternal = useRef(false)
  /** The tray unlocked while this was still reading the vault's state: finish on the lock screen. */
  const externalUnlockWaiting = useRef(false)
  const finishExternalUnlock = useCallback(() => {
    autoPrompted.current = true
    finishingExternal.current = true
    void secrets.vaultStatus()
      .then(async (s) => {
        setStatus(s)
        // Only when the vault really is open now.
        if (s.hasVault && !s.locked) {
          setError(null)
          await finishReady()
        }
      })
      .catch((err) => console.error('[VaultGate] external unlock failed:', err))
      .finally(() => { finishingExternal.current = false })
  }, [finishReady])
  useEffect(() => {
    const subscribe = window.electronAPI?.vault?.onUnlockedExternally
    if (typeof subscribe !== 'function') return
    return subscribe(() => {
      // Still reading the vault's state (a start from the login item): finish once the lock
      // screen is up, in the effect below. That status read may also see the vault open first.
      if (gateModeRef.current === 'loading') { externalUnlockWaiting.current = true; return }
      // The lock screen's own prompt was joined by the tray's: that one finishes.
      if (gateModeRef.current !== 'unlock' || finishingExternal.current || ownBioUnlock.current) return
      finishExternalUnlock()
    })
  }, [finishExternalUnlock])
  useEffect(() => {
    if (gateMode === 'loading' || !externalUnlockWaiting.current) return
    externalUnlockWaiting.current = false
    if (gateMode === 'unlock' && !finishingExternal.current && !ownBioUnlock.current) finishExternalUnlock()
  }, [gateMode, finishExternalUnlock])

  // Whether the window is in front, and whether the person came back, while the unlock screen shows.
  useEffect(() => {
    if (!isUnlock) return
    const update = () => setWindowActive(isWindowActive())
    const back = () => { update(); setReturned(true) }
    const onVisibility = () => { if (document.visibilityState === 'visible') back(); else update() }
    // Woke or unlocked the screen: a new occasion, even after a lock the person chose.
    const onResume = () => {
      autoPrompted.current = false
      setLockReason((reason) => (reason === 'user' ? 'system' : reason))
      back()
    }
    window.addEventListener('focus', back)
    window.addEventListener('blur', update)
    window.addEventListener('pointermove', back, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    const unsubscribe = window.electronAPI?.power?.onSystemResume?.(onResume)
    update()
    return () => {
      window.removeEventListener('focus', back)
      window.removeEventListener('blur', update)
      window.removeEventListener('pointermove', back)
      document.removeEventListener('visibilitychange', onVisibility)
      unsubscribe?.()
    }
  }, [isUnlock])

  // Open the biometric prompt by itself, once, when the rules allow (shell/biometricAutoPrompt.ts).
  useEffect(() => {
    if (!shouldAutoPromptBiometrics({
      locked: isUnlock && !!status?.hasVault && !!status?.locked,
      biometricsEnrolled: showBioUnlock,
      alreadyPrompted: autoPrompted.current,
      busy,
      reason: lockReason,
      windowActive,
      returned,
    })) return
    autoPrompted.current = true
    void handleUnlockBiometrics()
  }, [isUnlock, status, showBioUnlock, busy, lockReason, windowActive, returned, handleUnlockBiometrics])

  const handleEnroll = async () => {
    if (busy) return
    if (passphrase.length < 8) {
      setError(t('vault_gate_error_too_short'))
      return
    }
    if (passphrase !== confirm) {
      setError(t('vault_gate_error_mismatch'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const r = await secrets.enrollVault({
        passphrase,
        enableBiometrics: enableBio && !!status?.biometricsAvailable,
        initialSecrets: secrets.cacheSnapshot(),
      })
      if (r.ok === false) {
        setError(r.error)
        return
      }
      setPassphrase('')
      setConfirm('')
      await finishReady()
    } catch (err: any) {
      setError(err?.message || t('vault_gate_error_enroll'))
    } finally {
      setBusy(false)
    }
  }

  const isWab = boot?.loginType === 'wab'
  const openReset = () => {
    setResetConfirmed(false)
    setResetError(null)
    setResetOpen(true)
  }
  const handleReset = async () => {
    if (!resetConfirmed || resetBusy) return
    setResetBusy(true)
    setResetError(null)
    try {
      await resetForgottenDevicePassword()
      // Start clean, as removing a wallet does: a fresh window with no vault opens the
      // Greeter, whose Import restores the wallet. A wallet left open in this window
      // behind a manual lock is dropped with it.
      window.location.hash = '#/'
      window.location.reload()
    } catch (err) {
      console.error('[VaultGate] reset failed:', err)
      setResetError(t('vault_gate_forgot_failed'))
      setResetBusy(false)
    }
  }

  // Copy that names this platform's biometrics
  const bioButtonLabel = platform === 'mac' ? t('vault_gate_bio_touch_id') : platform === 'windows' ? t('vault_gate_bio_hello') : t('vault_gate_bio_generic')
  const unlockBody = !showBioUnlock
    ? t('vault_gate_unlock_body')
    : platform === 'mac' ? t('vault_gate_unlock_body_touch_id') : platform === 'windows' ? t('vault_gate_unlock_body_hello') : t('vault_gate_unlock_body_biometrics')
  const enrollBioLabel = platform === 'mac' ? t('vault_gate_enroll_bio_touch_id') : platform === 'windows' ? t('vault_gate_enroll_bio_hello') : t('vault_gate_enroll_bio_generic')

  const rateLimited = waitSeconds > 0
  const alertMessage = rateLimited ? t('vault_gate_rate_limited', { seconds: waitSeconds }) : error
  const describedBy = [alertMessage ? ERROR_ID : null, capsLock ? CAPS_ID : null].filter(Boolean).join(' ') || undefined

  const lengthOk = passphrase.length >= 8
  const matchOk = confirm.length > 0 && passphrase === confirm
  const strength: PasswordStrength = passwordStrength(passphrase)
  const networkName = boot?.network && boot.network !== 'main' ? (NETWORK_NAMES[boot.network] ?? boot.network) : ''

  const fieldShake = {
    ...(shaking ? { animation: `${shake} 300ms ease-in-out` } : {}),
    '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
  }

  const visibilityToggle = (shown: boolean, toggle: () => void, label: string) => (
    <InputAdornment position="end">
      <IconButton aria-label={label} aria-pressed={shown} onClick={toggle} edge="end" size="small" sx={{ color: 'text.secondary' }}>
        {shown ? <EyeOffOutlineIcon fontSize="small" aria-hidden="true" /> : <EyeOutlineIcon fontSize="small" aria-hidden="true" />}
      </IconButton>
    </InputAdornment>
  )

  // Unlocking: the arrow sits inside the field, after the show-password eye (as on macOS's login
  // screen and in 1Password). Enter does the same. Setting up a password keeps its full-width button.
  const passBusy = busy && !bioBusy
  const canUnlock = !!passphrase && !busy && !rateLimited
  const unlockAdornment = (
    <InputAdornment position="end" sx={{ gap: 0.5, mr: -0.75 }}>
      <IconButton aria-label={t('password_toggle_aria_label')} aria-pressed={showPass} onClick={() => setShowPass((v) => !v)} size="small" sx={{ color: 'text.secondary' }}>
        {showPass ? <EyeOffOutlineIcon fontSize="small" aria-hidden="true" /> : <EyeOutlineIcon fontSize="small" aria-hidden="true" />}
      </IconButton>
      <IconButton aria-label={t('vault_gate_unlock')} aria-busy={passBusy} onClick={() => void handleUnlockPassphrase()} disabled={!canUnlock}
        sx={{ width: 36, height: 36, borderRadius: '50%', bgcolor: 'text.primary', color: 'background.paper', transition: 'background-color 150ms, opacity 150ms',
          '&:hover': { bgcolor: 'text.primary', opacity: 0.88 },
          '&.Mui-disabled': { bgcolor: passBusy ? 'text.primary' : 'action.disabledBackground', color: passBusy ? 'background.paper' : 'text.disabled' } }}>
        {passBusy ? <CircularProgress size={16} sx={{ color: 'inherit' }} aria-hidden="true" /> : <ArrowForwardIcon sx={{ fontSize: 18 }} aria-hidden="true" />}
      </IconButton>
    </InputAdornment>
  )

  const busyLabel = (label: string) => (
    <Stack direction="row" alignItems="center" gap={1} component="span">
      <CircularProgress size={18} sx={{ color: 'inherit' }} aria-hidden="true" />
      <span>{label}</span>
    </Stack>
  )

  const check = (met: boolean, label: string) => (
    <Box component="li" aria-atomic="true" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {met
        ? <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 18, color: 'success.main' }} />
        : <EllipseOutlineIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary' }} />}
      <Box component="span" sx={visuallyHidden}>{met ? t('vault_gate_check_met') : t('vault_gate_check_unmet')} </Box>
      <Typography component="span" variant="body2" color={met ? 'text.primary' : 'text.secondary'}>{label}</Typography>
    </Box>
  )

  const strengthLevel = strength === 'strong' ? 3 : strength === 'fair' ? 2 : 1
  const strengthColor = strength === 'strong' ? 'success.main' : strength === 'fair' ? 'warning.main' : 'error.main'
  const strengthWord = strength === 'strong' ? t('vault_gate_strength_strong') : strength === 'fair' ? t('vault_gate_strength_fair') : t('vault_gate_strength_weak')

  const form = (
    <Stack spacing={2} alignItems="stretch" sx={{ textAlign: 'left' }}>
      {alertMessage && (
        <Alert id={ERROR_ID} severity="error" role="alert">
          {alertMessage}
        </Alert>
      )}

      {showBioUnlock && (
        <>
          <Button
            variant="contained"
            size="large"
            startIcon={bioBusy ? undefined : <FingerPrintOutlineIcon aria-hidden="true" />}
            onClick={() => void handleUnlockBiometrics()}
            disabled={busy || rateLimited}
            aria-busy={bioBusy}
            sx={{ py: 1.25 }}
          >
            {bioBusy ? busyLabel(t('vault_gate_unlocking')) : bioButtonLabel}
          </Button>
          <Stack direction="row" alignItems="center" gap={1.5} role="separator" aria-label={t('vault_gate_or_password')}>
            <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
            <Typography aria-hidden="true" variant="caption" color="text.secondary">{t('vault_gate_or_password')}</Typography>
            <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
          </Stack>
        </>
      )}

      <Box>
      <Box sx={fieldShake}>
        <TextField
          id="vault-gate-password"
          inputRef={passwordRef}
          label={t('vault_gate_password_label')}
          type={showPass ? 'text' : 'password'}
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          fullWidth
          // Hidden characters as bigger dots, a little apart, so you can count what you've typed (the
          // label and shown text keep their usual size).
          // A pill, its text and label set in a little from the round ends. Once something is typed the
          // label fades out (it stays the field's name for screen readers).
          sx={pillFieldSx(!!passphrase)}
          // Link the error to the field and state the rule up front (WCAG 3.3.1, 3.3.2).
          error={!!error}
          inputProps={{ 'aria-describedby': describedBy }}
          autoFocus={!showBioUnlock}
          autoComplete={isEnroll ? 'new-password' : 'current-password'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isEnroll) void handleUnlockPassphrase()
          }}
          // No gap in the outline for the label once it has faded out (something is typed).
          InputProps={{ notched: passphrase ? false : undefined, endAdornment: isEnroll ? visibilityToggle(showPass, () => setShowPass((v) => !v), t('password_toggle_aria_label')) : unlockAdornment }}
        />
      </Box>
        {/* Always present, so the warning is announced when it appears. */}
        <Box id={CAPS_ID} aria-live="polite" sx={{ px: 1.75, mt: capsLock ? 0.75 : 0 }}>
          {capsLock && (
            <Stack direction="row" alignItems="center" gap={0.75}>
              <WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 16, color: 'warning.main' }} />
              <Typography variant="caption" color="text.primary">{t('vault_gate_caps_lock')}</Typography>
            </Stack>
          )}
        </Box>
      </Box>

      {isEnroll && (
        <TextField
          id="vault-gate-confirm"
          label={t('vault_gate_confirm_label')}
          type={showConfirm ? 'text' : 'password'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          fullWidth
          error={!!error}
          inputProps={{ 'aria-describedby': describedBy }}
          autoComplete="new-password"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleEnroll()
          }}
          // The same pill as the password field above.
          sx={pillFieldSx(!!confirm)}
          InputProps={{ notched: confirm ? false : undefined, endAdornment: visibilityToggle(showConfirm, () => setShowConfirm((v) => !v), t('a11y_toggle_confirm_password_visibility')) }}
        />
      )}

      {isEnroll && (
        <Stack spacing={1.5}>
          {/* How strong the password is, centred, above the rules it has to meet. */}
          {passphrase && (
            <Stack direction="row" alignItems="center" justifyContent="center" gap={1.5}>
              <Stack direction="row" gap={0.5} aria-hidden="true">
                {[1, 2, 3].map((segment) => (
                  <Box key={segment} sx={{ width: 28, height: 6, borderRadius: 3, bgcolor: segment <= strengthLevel ? strengthColor : 'divider' }} />
                ))}
              </Stack>
              <Typography variant="body2" color="text.secondary" aria-live="polite">
                <Box component="span" sx={visuallyHidden}>{t('vault_gate_strength_label')} </Box>
                {strengthWord}
              </Typography>
            </Stack>
          )}
          <Box component="ul" aria-live="polite" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            {check(lengthOk, t('vault_gate_check_length'))}
            {check(matchOk, t('vault_gate_check_match'))}
          </Box>
          {status?.biometricsAvailable && (
            <FormControlLabel
              control={<Checkbox checked={enableBio} onChange={(e) => setEnableBio(e.target.checked)} />}
              label={<Typography variant="body2" color="text.primary">{enrollBioLabel}</Typography>}
            />
          )}
          {status?.needsMigration && (
            <Alert severity="warning" role="note">
              {t('vault_gate_migration_note')}
            </Alert>
          )}
        </Stack>
      )}

      {isEnroll && <Button
        variant={showBioUnlock ? 'outlined' : 'contained'}
        size="large"
        onClick={isEnroll ? handleEnroll : handleUnlockPassphrase}
        disabled={busy || !passphrase || (isEnroll && !confirm) || (!isEnroll && rateLimited)}
        aria-busy={busy && !bioBusy}
        sx={{ py: 1.25 }}
      >
        {busy && !bioBusy
          ? busyLabel(isEnroll ? t('vault_gate_protecting') : t('vault_gate_unlocking'))
          : isEnroll ? t('vault_gate_protect') : t('vault_gate_unlock')}
      </Button>}

      {isUnlock && (
        <Button variant="text" onClick={openReset} disabled={busy} sx={{ alignSelf: 'center', color: 'text.secondary' }}>
          {t('vault_gate_forgot')}
        </Button>
      )}
    </Stack>
  )

  const gatePanel = (
    <Stack sx={{ minHeight: '100%', px: { xs: 3, sm: 5 }, py: { xs: 3, sm: 4 } }}>
      {/* The wordmark, centred (clear of the macOS traffic lights); the window can be dragged from this strip. */}
      <Stack direction="row" alignItems="center" justifyContent="center" gap={1.25} sx={{ minHeight: 44, ...dragRegion }}>
        <Box aria-hidden="true" sx={{ width: 28, height: 28, color: 'text.primary' }}><AppLogo color="currentColor" /></Box>
        <Typography variant="h5" component="p">{appName}</Typography>
      </Stack>

      <Box
        component="main"
        aria-labelledby={gateMode === 'loading' ? undefined : TITLE_ID}
        aria-describedby={gateMode === 'loading' ? undefined : BODY_ID}
        sx={{ flex: 1, display: 'grid', placeItems: 'center', py: 4 }}
      >
        {gateMode === 'loading' ? (
          <CircularProgress color="info" aria-label={t('a11y_vault_loading')} />
        ) : (
          // Unlocking and the lock picture as one balanced pair, centred in the window with a set gap
          // between them (not stretched across a wide grid, which left the form hugging the left edge
          // and a wide empty right). One column when narrow, the picture on top.
          <Box sx={{ width: '100%', display: 'grid', justifyContent: 'center', alignItems: 'center',
            gridTemplateColumns: { xs: 'minmax(0, 440px)', md: 'minmax(0, 420px) auto' },
            columnGap: { md: 8, lg: 12 }, rowGap: { xs: 3, sm: 4 } }}>
            <Box sx={{ order: { xs: -1, md: 0 }, gridColumn: { md: 2 }, gridRow: { md: 1 }, minWidth: 0 }}>
              <ExplainerPanel bare art={<LockArt />} groups={[]} />
            </Box>
            <Box sx={{ gridColumn: { md: 1 }, gridRow: { md: 1 }, width: '100%', minWidth: 0, textAlign: { xs: 'center', md: 'left' } }}>
            <Typography id={TITLE_ID} variant="h1" sx={{ textWrap: 'balance', fontSize: { xs: 24, md: 28 }, fontWeight: 300, lineHeight: 1.25, letterSpacing: '-0.01em' }}>
              {isEnroll ? t('vault_gate_enroll_title') : t('vault_gate_unlock_title')}
            </Typography>
            {/* Which wallet and network this unlocks, under the greeting */}
            {isUnlock && (profileName || networkName) && (
              <Stack direction="row" alignItems="center" justifyContent={{ xs: 'center', md: 'flex-start' }} gap={1.25} sx={{ mt: 1.25 }}>
                {profileName && (() => {
                  const who = <>
                    <WalletAvatar name={profileName} size={36} />
                    <Typography component="span" noWrap sx={{ maxWidth: 260, fontSize: 22, fontWeight: 700, lineHeight: 1.25, letterSpacing: '-0.01em' }}>{profileName}</Typography>
                  </>
                  // One profile: just who it is, as on a Mac or Windows lock screen with one account.
                  if (!hasProfiles) return <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1.25, py: 0.5, minWidth: 0 }}>{who}</Box>
                  // More than one: the name opens a choice, this profile or another one straight after unlocking.
                  return <ButtonBase onClick={event => setProfileMenu(event.currentTarget)} aria-haspopup="menu" aria-expanded={!!profileMenu}
                        aria-label={t('vault_gate_switch_profile', { name: profileName })}
                        sx={{ display: 'inline-flex', alignItems: 'center', gap: 1.25, py: 0.5, pl: 0.5, pr: 1, mx: -0.5, borderRadius: 999,
                          '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing } }}>
                        {who}<ChevronDownIcon aria-hidden="true" sx={{ fontSize: 20, color: 'text.secondary', ml: -0.25 }} />
                      </ButtonBase>
                })()}
                {networkName && <Chip size="small" variant="outlined" label={networkName} aria-label={t('vault_gate_network_label', { name: networkName })} />}
              </Stack>
            )}
            {isUnlock && profileName && hasProfiles && <>
              <Menu data-vault-gate="1" anchorEl={profileMenu} open={!!profileMenu} onClose={() => setProfileMenu(null)}>
                <MenuItem selected={!otherProfile} onClick={() => chooseOtherProfile(false)}>
                  <ListItemIcon>{!otherProfile ? <CheckmarkIcon fontSize="small" /> : <Box sx={{ width: 18 }} />}</ListItemIcon>{profileName}
                </MenuItem>
                <MenuItem selected={otherProfile} onClick={() => chooseOtherProfile(true)}>
                  <ListItemIcon>{otherProfile ? <CheckmarkIcon fontSize="small" /> : <Box sx={{ width: 18 }} />}</ListItemIcon>{t('vault_gate_other_profile')}
                </MenuItem>
              </Menu>
              {otherProfile && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>{t('vault_gate_other_profile_on')}</Typography>}
            </>}
            <Typography id={BODY_ID} variant="body1" color="text.secondary" sx={{ mt: 1.5, mb: 4, mx: { xs: 'auto', md: 0 }, maxWidth: '44ch', textWrap: 'pretty' }}>
              {isEnroll ? t('vault_gate_enroll_body') : unlockBody}
            </Typography>

            {form}
            {isUnlock && updatedSinceUnlock && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2, maxWidth: '44ch', mx: { xs: 'auto', md: 0 }, textWrap: 'pretty' }}>{t('vault_gate_keychain_note')}</Typography>}
            {/* More than one profile: the name above offers to choose which to open, in the Profiles sheet,
                straight after unlocking. Nothing about the profiles is shown before then. */}
            </Box>
          </Box>
        )}
      </Box>

      <BottomSheet
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title={t('vault_gate_forgot')}
        busy={resetBusy}
        width="xs"
        // Above the gate's own overlay.
        DialogProps={{ sx: { zIndex: (z) => z.zIndex.modal + 20 }, ...({ 'data-vault-gate': '1' } as object) }}
        actions={
          // Two equal buttons across the row, as on the app's other sheets: Cancel, then the reset.
          <Stack direction="row" gap={1} sx={{ width: '100%' }}>
            <Button size="large" variant="outlined" onClick={() => setResetOpen(false)} disabled={resetBusy} sx={{ flex: '1 1 0' }}>{t('vault_gate_forgot_cancel')}</Button>
            <Button size="large" variant="contained" color="error" onClick={handleReset} disabled={!resetConfirmed || resetBusy} aria-busy={resetBusy} sx={{ flex: '1 1 0' }}>
              {resetBusy ? busyLabel(t('vault_gate_forgot_resetting')) : t('vault_gate_forgot_reset')}
            </Button>
          </Stack>
        }
      >
        {/* What happens, in one line under a key; the one thing that matters, on a tinted card; and the
            confirmation as a whole row you can click. */}
        <Stack spacing={2.5} alignItems="center">
          <Box aria-hidden="true" sx={{ width: 56, height: 56, borderRadius: '50%', display: 'grid', placeItems: 'center', color: theme => theme.tokens.warning, bgcolor: theme => alpha(theme.tokens.warning, 0.12) }}>
            <KeyOutlineIcon sx={{ fontSize: 28 }} />
          </Box>
          <Typography variant="body1" color="text.secondary" sx={{ textAlign: 'center', textWrap: 'balance', mt: '12px !important' }}>{isWab ? t('vault_gate_forgot_body_wab') : t('vault_gate_forgot_body')}</Typography>
          <Stack role="note" direction="row" gap={1.25} alignItems="flex-start" sx={{ alignSelf: 'stretch', px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => alpha(theme.tokens.warning, theme.palette.mode === 'dark' ? 0.16 : 0.1) }}>
            <WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 20, mt: '1px', color: theme => theme.tokens.warning, flexShrink: 0 }} />
            <Typography variant="body2" sx={{ fontWeight: 500 }}>{isWab ? t('vault_gate_forgot_warning_wab') : t('vault_gate_forgot_warning')}</Typography>
          </Stack>
          <FormControlLabel
            control={<Checkbox checked={resetConfirmed} onChange={(e) => setResetConfirmed(e.target.checked)} disabled={resetBusy} />}
            label={<Typography variant="body2" sx={{ fontWeight: 600 }}>{isWab ? t('vault_gate_forgot_confirm_wab') : t('vault_gate_forgot_confirm')}</Typography>}
            sx={{ alignSelf: 'stretch', m: 0, pl: 0.5, pr: 2, py: 0.25, borderRadius: 3, border: '1px solid', borderColor: resetConfirmed ? 'text.primary' : 'divider',
              transition: 'border-color 150ms, background-color 150ms', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}
          />
          {resetError && <Alert severity="error" role="alert" sx={{ alignSelf: 'stretch' }}>{resetError}</Alert>}
        </Stack>
      </BottomSheet>
    </Stack>
  )

  // The app's tree sits in the same place whether or not a gate shows over it: the enroll overlay
  // (the first secret write asks for a password) must not remount the app beneath it, or a flow in
  // progress (opening a wallet, a copy from a phone) starts over. Our theme wraps only the gate;
  // the app's own AppThemeProvider owns the app's.
  const appTree = gateMode === 'ready' || isEnroll ? children : null

  // Over the mounted app (enroll), a sheet the app opens beneath (What's new, a prompt) would be the
  // newest modal, and its focus trap would pull focus back from these fields. Whenever one appears,
  // the gate is opened again, so it is the top modal once more. The gate's own sheets and menus
  // carry data-vault-gate and don't count.
  const [raise, setRaise] = useState(0)
  useEffect(() => {
    if (!showGate || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof HTMLElement && node.classList.contains('MuiModal-root') && !node.hasAttribute('data-vault-gate')) {
            setRaise(n => n + 1)
            return
          }
        }
      }
    })
    observer.observe(document.body, { childList: true })
    return () => observer.disconnect()
  }, [showGate])

  if (!showGate) return <>{appTree}</>

  return (
    <>
      {appTree}
      <ThemeProvider theme={theme}>
      <CssBaseline />
      {/* A modal, so it is the top one: a sheet left open in the app beneath (enroll keeps the app
          mounted) can't pull focus back from these fields, and the app is hidden from screen readers. */}
      {showGate && (
        <Modal key={raise} data-vault-gate="1" open hideBackdrop disableAutoFocus disableEscapeKeyDown disableRestoreFocus sx={{ zIndex: (z) => z.zIndex.modal + 10 }}>
        <Box
          sx={{
            position: 'fixed',
            inset: 0,
            outline: 'none',
            overflowY: 'auto',
            bgcolor: 'background.default',
            backgroundImage: `linear-gradient(180deg, ${theme.tokens.canvasTop} 0%, ${theme.tokens.canvasBase} 60%)`,
          }}
        >
          {/* The same drifting lights as onboarding and the welcome, behind the unlock panel. */}
          <DriftBackground />
          {/* Full height, so the panel (and its unlock form) centres in the window. */}
          <Box sx={{ position: 'relative', zIndex: 1, minHeight: '100%', display: 'flex', flexDirection: 'column', '& > *': { flex: 1 } }}>{gatePanel}</Box>
        </Box>
        </Modal>
      )}
      </ThemeProvider>
    </>
  )
}

export default VaultGate
