import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import InfoPopover from '../../components/InfoPopover'
import { Alert, Box, Button, Checkbox, CircularProgress, Container, FormControlLabel, IconButton, Link, Paper, Stack, Tab, Tabs, TextField, Typography } from '@mui/material'

import { PrivateKey, Utils } from '@bsv/sdk'
import { PrivilegedKeyManager } from '@bsv/wallet-toolbox-client'
import { Link as RouterLink } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { WalletContext, createDisabledPrivilegedManager } from '../../WalletContext'
import { UserContext } from '../../UserContext'
import { DEFAULT_CHAIN, DEFAULT_USE_MESSAGE_BOX, MESSAGEBOX_HOST } from '../../config'
import type { WalletNetwork as WalletChain } from '../../networkConfig'
import { GREETER_START_KEY } from '../../components/LeaveTryOutDialog'
import * as secrets from '../../services/secrets'
import { deriveMnemonicWallet, findSharesInText, normalizeRecoveryPhrase, generateEntropyShares, generateRecoveryPhrase, parseShare, recoverSecretFromShares, verifyMnemonicWallet } from '../../utils/mnemonicRecovery'
import { MnemonicProfileWalletManager } from '../../services/MnemonicProfileWalletManager'
import { classifyImportInput, keySecretFromBytes, looksLikeHexKey, countWords, type ImportSecret } from '../../utils/importSecret'
import RecoveryPhrase from '../../components/RecoveryPhrase'
import { dragRegion } from '../../components/shell/windowChrome'
import AppLogo from '../../components/AppLogo'
import { getWalletService } from '../../hooks/useWalletService'
import { markRestoreChecked } from '../../services/backupCache/firstOpen'
import QrScanner from '../Dashboard/Payments/QrScanner'
import { recoveryOptionsFor } from '../Recovery/recoveryOptions'
import { derivePresentationKeyFromMnemonic } from '../../utils/keyMaterial'
import { AlertCircleOutlineIcon, TimeOutlineIcon, CheckmarkCircleIcon, CheckmarkCircleOutlineIcon, ClipboardOutlineIcon, DownloadOutlineIcon, ArrowBackIcon, ArrowForwardIcon, CopyOutlineIcon, DocumentTextOutlineIcon, EyeOutlineIcon, KeyOutlineIcon, LayersOutlineIcon, MenuOutlineIcon, PeopleOutlineIcon, PersonCircleOutlineIcon, QrCodeOutlineIcon, WalletOutlineIcon, ScanOutlineIcon, PhonePortraitOutlineIcon } from '../../components/icons'
import OfflineBanner from '../../components/shell/OfflineBanner'
import { markFirstRunSeen, markWalletCreated } from '../../components/firstRun/firstRunStore'
import { toast } from '../../utils/toast'
import { useExportDataToFile } from '../../utils/exportDataToFile'
import { QRCodeSVG } from 'qrcode.react'
import { markWalletBackedUp } from '../../services/walletCheck/backupMarker'
import { markTryOutWallet } from '../../services/walletCheck/tryOutMarker'
import { readSkipBackupCheck } from '../../utils/devSettings'
import PhraseCheck from './PhraseCheck'
import CopyFromPhone from './CopyFromPhone'
import BottomSheet from '../../components/BottomSheet'
import type { ReceivedWallet } from '../../services/walletCopy/desktopReceiver'
import { applyPhoneBundle } from '../../services/walletCopy/phoneBundle'
import { rememberDevice } from '../../services/walletCopy/devices'
import { makePhraseCheck, phraseCheckPassed } from './phraseCheckModel'
import { KeyTurnArt } from '../../components/art/KeyTurnArt'
import { BrowserSignArt } from '../../components/art/BrowserSignArt'
import { ErrorArt } from '../../components/art/ErrorArt'
import { RestoreArt } from '../../components/art/RestoreArt'
import DriftBackground from '../../components/art/DriftBackground'
import { pillTabs } from '../../components/pillTabs'
import KeyCap from '../../components/shell/KeyCap'
import { hasOpenOverlay, isMacPlatform } from '../../components/shell/shortcuts'
import { ExplainerPanel, ProgressSteps, TwoColumn, type ExplainerItem } from './GreeterLayout'
import { plainWalletError } from '../../utils/walletErrors'
import { holdContentProtection } from '../../utils/contentProtection'

type EntryMode = 'welcome' | 'create' | 'import' | 'phone'

/** New wallets use BSV Wallet's mnemonic scheme. Saved legacy identities keep their own unlock flow. */
export default function Greeter({ history, initialMode = 'welcome' }: { history: any; initialMode?: EntryMode }) {
  const { managers, loginType, finalizeConfig, saveEnhancedSnapshot, initializingBackendServices, snapshotLoaded } = useContext(WalletContext)
  const { appVersion } = useContext(UserContext)
  const { t } = useTranslation()
  const [mode, setMode] = useState<EntryMode>(initialMode)
  const [phraseCopied, setPhraseCopied] = useState(false)
  const [phrase, setPhrase] = useState('')
  // null: not chosen yet, which means a new phrase (BSV Browser, BSV Wallet), not BSV Desktop 2.
  const [desktopV2, setDesktopV2] = useState<boolean | null>(null)
  const [saved, setSaved] = useState(false)
  // The new phrase starts blurred; one press shows it (then the same button copies it).
  const [revealed, setRevealed] = useState(false)
  // How to back up the new wallet: its recovery phrase, or three backup shares made from it.
  const [backupMethod, setBackupMethod] = useState<'phrase' | 'shares'>('phrase')
  const [shares, setShares] = useState<string[]>([])
  const exportFile = useExportDataToFile()
  // "Try out BSV Browser first": a new wallet opened straight away, its phrase saved for later
  // (Home keeps asking to back it up). The welcome stays on screen while it opens.
  const [tryingOut, setTryingOut] = useState(false)
  // Blurred again while the window is in the background (as 1Password does).
  const [away, setAway] = useState(false)
  // After "I saved it": pick the right word for three positions, or skip for now.
  const [createStep, setCreateStep] = useState<'show' | 'check'>('show')
  const [picks, setPicks] = useState<Record<number, string>>({})
  const questions = useMemo(() => makePhraseCheck(phrase), [phrase])
  const checkPassed = phraseCheckPassed(questions, picks)
  const showingPhrase = mode === 'create' && !!phrase
  // While the phrase is on screen the window is kept out of screenshots and screen recordings.
  useEffect(() => {
    if (!showingPhrase) return
    return holdContentProtection()
  }, [showingPhrase])
  useEffect(() => {
    if (!showingPhrase) return
    const blur = () => setAway(true)
    const focus = () => setAway(false)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    return () => { window.removeEventListener('blur', blur); window.removeEventListener('focus', focus); setAway(false) }
  }, [showingPhrase])
  const [importMethod, setImportMethod] = useState<'phrase' | 'shares' | 'file'>('phrase')
  const [shareInputs, setShareInputs] = useState(['', '', ''])
  const currentShares = useRef(shareInputs)
  const [scanShares, setScanShares] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const manager: any = managers.walletManager
  const startupError = getWalletService().startupError
  const hasSavedWallet = !!secrets.getSnapshot()
  const legacy = hasSavedWallet && (loginType === 'wab' || loginType === 'mnemonic-advanced')
  useEffect(() => { currentShares.current = shareInputs }, [shareInputs])

  const collectShare = (value: string) => {
    try {
      const nextShare = parseShare(value)
      const existing = currentShares.current.filter(s => s.trim()).map(parseShare)
      if (existing.some(share => share.x === nextShare.x && share.y === nextShare.y)) return
      if (existing.some(share => share.integrity !== nextShare.integrity || share.threshold !== nextShare.threshold)) {
        throw new Error(t('greeter_error_share_other_backup'))
      }
      const position = currentShares.current.findIndex(share => !share.trim())
      if (position < 0) throw new Error(t('greeter_error_shares_full'))
      const next = currentShares.current.map((share, index) => index === position ? nextShare.raw : share)
      currentShares.current = next; setShareInputs(next); setError('')
      if (existing.length + 1 >= nextShare.threshold) setScanShares(false)
    } catch (e: any) { setError(e.message); setScanShares(false) }
  }

  useEffect(() => {
    if (manager?.authenticated && managers.permissionsManager && snapshotLoaded) history.replace('/dashboard')
  }, [manager?.authenticated, managers.permissionsManager, snapshotLoaded, history])

  const configure = (loginType: 'mnemonic' | 'direct-key' = 'mnemonic', network: WalletChain = DEFAULT_CHAIN) => {
    if (hasSavedWallet) return
    // Already set up for this and waiting for keys (warmed up on the welcome screen): keep it.
    const current = getWalletService().getSnapshot()
    if (current.loginType === loginType && current.selectedNetwork === network && current.managers.walletManager && !current.managers.walletManager.authenticated && ['authenticated', 'initializing'].includes(current.lifecycle)) return
    const ok = finalizeConfig({
      wabUrl: '', wabInfo: null, method: '', network,
      storageUrl: '', messageBoxUrl: MESSAGEBOX_HOST,
      loginType, useWab: false, useRemoteStorage: false, useMessageBox: DEFAULT_USE_MESSAGE_BOX,
    })
    if (!ok) throw new Error(t('greeter_error_prepare_wallet'))
  }

  /**
   * New wallets only: configure this login type if needed and wait for its manager.
   * Changing the login type replaces the manager, which the service rebuilds asynchronously.
   */
  const walletManagerFor = (loginType: 'mnemonic' | 'direct-key'): Promise<any> => {
    const svc = getWalletService()
    const managerOf = (s: ReturnType<typeof svc.getSnapshot>) =>
      s.loginType === loginType && !['unconfigured', 'configured', 'initializing'].includes(s.lifecycle) ? s.managers.walletManager : undefined
    if (managerOf(svc.getSnapshot())) return Promise.resolve(managerOf(svc.getSnapshot()))
    if (svc.getSnapshot().loginType !== loginType) configure(loginType)
    return new Promise((resolve, reject) => {
      const finish = (manager?: any, error?: Error) => {
        clearTimeout(timer)
        svc.off('stateChanged', check)
        if (manager) resolve(manager); else reject(error)
      }
      const check = (s: ReturnType<typeof svc.getSnapshot>) => {
        const manager = managerOf(s)
        if (manager) finish(manager)
        else if (s.lifecycle === 'error') finish(undefined, new Error(svc.startupError || t('greeter_error_prepare_wallet')))
      }
      const timer = setTimeout(() => finish(undefined, new Error(t('greeter_error_still_getting_ready'))), 30_000)
      svc.on('stateChanged', check)
      check(svc.getSnapshot())
    })
  }

  /** A private key, a BSV Desktop 2 phrase, or older private-key shares open as a single-key wallet like BSV Desktop 2. */
  const openKeyWallet = async (secret: Extract<ImportSecret, { kind: 'key' }>) => {
    const keyManager = await walletManagerFor('direct-key')
    // A failed service build can leave the manager authenticated with no wallet; start over.
    if (keyManager.authenticated) keyManager.destroy()
    // Saved first: the profile and the Security page read the key and phrase from here.
    secrets.setKeyHex(secret.keyHex)
    if (secret.mnemonic) secrets.setMnemonic(secret.mnemonic)
    else secrets.clearMnemonic()
    await keyManager.providePrimaryKey(secret.keyBytes)
    await keyManager.providePrivilegedKeyManager(createDisabledPrivilegedManager())
    if (!keyManager.authenticated || !keyManager.underlying) throw new Error(t('greeter_error_open_this_wallet'))
    secrets.setSnapshot(saveEnhancedSnapshot())
    setPhrase('')
    setShareInputs(['', '', ''])
    history.replace('/dashboard')
  }

  // Get the wallet manager ready while the welcome is read, so Create, Try out and Restore start
  // from a prepared service instead of building it after the click. Coming from "Start over" on a
  // try-out wallet, open straight on the screen that was chosen there.
  useEffect(() => {
    if (hasSavedWallet || legacy) return
    let start = ''
    try { start = sessionStorage.getItem(GREETER_START_KEY) || ''; sessionStorage.removeItem(GREETER_START_KEY) } catch { /* the welcome, then */ }
    if (start === 'create' || start === 'import') { begin(start); return }
    try { configure() } catch { /* a click will try again and show the error */ }
  }, [])

  /**
   * On the way to Create or Try out (pointer over, or focus on, either button): make the new
   * wallet's phrase now and create its local storage in the background, so opening it later is
   * quick. Only once; if neither is clicked, that storage stays empty and unused.
   */
  const prepared = useRef<{ phrase: string; network: WalletChain } | null>(null)
  const prepareNewWallet = (network: WalletChain = DEFAULT_CHAIN) => {
    if (prepared.current || hasSavedWallet) return
    try {
      const phrase = generateRecoveryPhrase()
      prepared.current = { phrase, network }
      const identity = new PrivateKey(Utils.toArray(deriveMnemonicWallet(phrase).keyHex, 'hex')).toPublicKey().toString()
      void window.electronAPI?.storage?.makeAvailable?.(identity, network).catch(() => { /* it's made when the wallet opens */ })
    } catch { prepared.current = null }
  }

  // Trying out: once begin('create') has made the phrase, open the wallet with it. If it didn't
  // open, leave nothing half-saved behind (a phrase and key with no wallet), and go back to the welcome.
  useEffect(() => {
    if (!tryingOut || mode !== 'create' || !phrase || busy) return
    void enterWallet().finally(() => {
      if (history.location.pathname.startsWith('/dashboard')) return
      if (!secrets.getSnapshot()) { secrets.clearMnemonic(); secrets.clearKeyHex() }
      setTryingOut(false); setPhrase(''); setMode('welcome')
    })
  }, [tryingOut, mode, phrase]) // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (next: EntryMode, network: WalletChain = DEFAULT_CHAIN) => {
    setError('')
    try {
      configure('mnemonic', network)
      setMode(next)
      if (next === 'create') {
        // The phrase prepared on the way here (its storage already made), else a fresh one.
        const ready = prepared.current?.network === network ? prepared.current.phrase : ''
        prepared.current = null
        setPhrase(ready || generateRecoveryPhrase())
        setSaved(false)
        setRevealed(false)
        setBackupMethod('phrase')
        setShares([])
        setCreateStep('show')
        setPicks({})
      }
    } catch (e: any) { setError(e.message) }
  }

  const enterWallet = async () => {
    setError('')
    setBusy(true)
    try {
      let recoveryPhrase = phrase
      if (mode === 'import' && importMethod === 'phrase') {
        // A saved phrase wallet can only be repaired with its own BSV Wallet phrase.
        const secret = classifyImportInput(phrase, hasSavedWallet ? false : desktopV2Selected)
        if (secret.kind === 'key') {
          if (hasSavedWallet) throw new Error(t('greeter_error_key_other_wallet'))
          await openKeyWallet(secret)
          return
        }
        recoveryPhrase = secret.mnemonic
      }
      if (mode === 'import' && importMethod === 'shares') {
        const recovered = recoverSecretFromShares(shareInputs)
        if (recovered.kind === 'legacy') {
          // Older shares split a raw private key rather than a phrase.
          if (hasSavedWallet) throw new Error(t('greeter_error_legacy_shares_other_wallet'))
          await openKeyWallet(keySecretFromBytes(recovered.primaryKey, 'legacy-shares'))
          return
        }
        recoveryPhrase = recovered.mnemonic
      }
      // An earlier key import may have switched a new wallet to direct-key; switch back.
      const manager: any = hasSavedWallet ? managers.walletManager : await walletManagerFor('mnemonic')
      if (!manager || (hasSavedWallet && loginType !== 'mnemonic')) throw new Error(t('greeter_error_still_getting_ready'))
      // Profile 0 anchors the phrase (the saved key); the snapshot holds the open profile's key.
      const material = deriveMnemonicWallet(recoveryPhrase)
      const profileIndex = manager instanceof MnemonicProfileWalletManager ? manager.activeProfileIndex : 0
      const active = profileIndex === 0 ? material : deriveMnemonicWallet(recoveryPhrase, profileIndex)
      // Saved-wallet recovery may repair missing material only for the same identity.
      if (hasSavedWallet) {
        const snapshotHex = manager.primaryKey ? Utils.toHex(manager.primaryKey) : ''
        const storedHex = secrets.getKeyHex() || ''
        if (!snapshotHex && !storedHex) throw new Error(t('greeter_error_verify_identity'))
        if (snapshotHex) verifyMnemonicWallet(active.mnemonic, snapshotHex, undefined, profileIndex)
        if (storedHex) verifyMnemonicWallet(material.mnemonic, storedHex)
      }
      if (manager.authenticated && manager.underlying) {
        verifyMnemonicWallet(active.mnemonic, Utils.toHex(manager.primaryKey), undefined, profileIndex)
      }
      secrets.setKeyHex(material.keyHex)
      secrets.setMnemonic(material.mnemonic)
      // A phrase made here has no backup to look for: no request to the backup service on first open.
      if (mode === 'create') { try { markRestoreChecked(material.identityKey, getWalletService().selectedNetwork) } catch { /* the first open looks once, which is harmless */ } }
      if (!manager.authenticated || !manager.underlying) {
        // A failed service build can leave SimpleWalletManager authenticated with
        // no underlying wallet. Reset only that in-memory manager for a retry.
        if (manager.authenticated) manager.destroy()
        if (manager instanceof MnemonicProfileWalletManager) {
          await manager.unlockActiveProfile(active).catch(() => {})
        } else {
          await manager.providePrimaryKey(material.keyBytes)
          await manager.providePrivilegedKeyManager(new PrivilegedKeyManager(async () => material.privilegedKey))
        }
      }
      if (!manager.authenticated || !manager.underlying) throw new Error(t('greeter_error_open_wallet_retry'))
      secrets.setSnapshot(saveEnhancedSnapshot())
      // A brand-new wallet: the first-run welcome opens on "Your wallet is ready".
      if (mode === 'create' && tryingOut) {
        // Straight to the empty wallet, as asked: no first-run welcome over it.
        try { (manager.listProfiles?.() ?? []).forEach((profile: any) => { markFirstRunSeen(profile.id); markTryOutWallet(profile.id) }) } catch { /* it shows once, which is harmless */ }
      } else if (mode === 'create') {
        markWalletCreated()
        // Words checked back: the phrase counts as backed up, for every profile it restores. Skipped: Home keeps asking.
        if (checkPassed || sharesChecked) { try { (manager.listProfiles?.() ?? []).forEach((profile: any) => markWalletBackedUp(profile.id)) } catch { /* the reminder stays, which is safe */ } }
      }
      setPhrase('')
      setShareInputs(['', '', ''])
      history.replace('/dashboard')
    } catch (e: any) { setError(plainWalletError(e.message || '', t) || t('greeter_error_open_wallet')) }
    finally { setBusy(false) }
  }

  /**
   * Copy from phone (CopyFromPhone): the phrase, the profiles and the phone's settings arrived, and
   * each profile's records are already in this computer's storage. Open it as importing the
   * phrase does, with the phone's profiles (same indices, same names) and its network.
   */
  const openCopiedWallet = async (copied: ReceivedWallet) => {
    const network = copied.chain as WalletChain
    configure('mnemonic', network)
    // Switching network rebuilds the manager: wait for the one on this network, not the one it replaces.
    const svc = getWalletService()
    const manager: any = await new Promise((resolve, reject) => {
      const ready = (s: ReturnType<typeof svc.getSnapshot>) => s.loginType === 'mnemonic' && s.selectedNetwork === network && !['unconfigured', 'configured', 'initializing'].includes(s.lifecycle) ? s.managers.walletManager : undefined
      const finish = (m?: any, error?: Error) => { clearTimeout(timer); svc.off('stateChanged', check); if (m) resolve(m); else reject(error) }
      const check = (s: ReturnType<typeof svc.getSnapshot>) => { const m = ready(s); if (m) finish(m); else if (s.lifecycle === 'error') finish(undefined, new Error(svc.startupError || t('greeter_error_prepare_wallet'))) }
      const timer = setTimeout(() => finish(undefined, new Error(t('greeter_error_still_getting_ready'))), 30_000)
      svc.on('stateChanged', check)
      check(svc.getSnapshot())
    })
    if (!(manager instanceof MnemonicProfileWalletManager)) throw new Error(t('greeter_error_still_getting_ready'))
    manager.adoptProfiles(copied.offer.profiles.map(p => ({ index: p.index, name: p.name })), { removed: copied.offer.removed ?? [], network })
    const material = deriveMnemonicWallet(copied.mnemonic)
    secrets.setKeyHex(material.keyHex)
    secrets.setMnemonic(material.mnemonic)
    if (manager.authenticated) manager.destroy()
    await manager.unlockActiveProfile(material)
    if (!manager.authenticated || !(manager as any).underlying) throw new Error(t('greeter_error_open_wallet_retry'))
    secrets.setSnapshot(saveEnhancedSnapshot())
    try { applyPhoneBundle(copied.bundle, copied.offer.profiles, copied.chain) } catch { /* settings are a convenience; the wallet is open */ }
    rememberDevice(copied.offer.identityKey, { name: copied.peer.name, platform: copied.peer.platform, lastCopiedAt: Date.now(), direction: 'from' })
    // It came from the phone, where it was already set up: no first-run welcome over it.
    try { (manager.listProfiles?.() ?? []).forEach((profile: any) => markFirstRunSeen(profile.id)) } catch { /* it shows once, which is harmless */ }
    history.replace('/dashboard')
  }

  /** Copies a secret (the words or a share), then clears it from the clipboard after a minute if it's still there. */
  const copySecret = async (copied: string, title = t('copy_copied')) => {
    try {
      await navigator.clipboard.writeText(copied)
      setPhraseCopied(true)
      toast.success(t('greeter_toast_copied_clears', { title }))
      window.setTimeout(() => setPhraseCopied(false), 3000)
      window.setTimeout(async () => {
        // The main process does it, so it works with the window in the background too.
        try { await window.electronAPI?.clearClipboardIf?.(copied) } catch { /* leave it */ }
      }, 60_000)
    } catch { setError(t('greeter_error_copy')) }
  }

  /** The identity the phrase opens, written into the backup files so it's clear which wallet they're for. */
  const identityOf = (words: string) => { try { return new PrivateKey(Utils.toArray(deriveMnemonicWallet(words).keyHex, 'hex')).toPublicKey().toString() } catch { return '' } }
  const savePhraseFile = async () => {
    const data = t('greeter_phrase_file_contents', { phrase, identity: identityOf(phrase) })
    await exportFile({ data, filename: `${t('greeter_phrase_file_name')}.txt`, type: 'text/plain' })
  }
  const makeShares = () => {
    setError('')
    try { setShares(generateEntropyShares(phrase)); setSaved(false) } catch (e: any) { setError(e.message || t('greeter_error_create_shares')) }
  }
  const saveShareFile = async (share: string, index: number) => {
    const data = t('greeter_share_file_contents', { n: index + 1, share, identity: identityOf(phrase) })
    await exportFile({ data, filename: `${t('greeter_share_file_name', { n: index + 1 })}.txt`, type: 'text/plain' })
  }

  /** Saved share files (the .txt the app writes, in any language): pull the share codes out and fill the fields. */
  const openShareFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setError('')
    const texts = await Promise.all([...files].map(file => file.size > 64_000 ? Promise.resolve('') : file.text()))
    const found = texts.flatMap(findSharesInText)
    if (!found.length) { setError(t('greeter_share_files_none')); return }
    setShareInputs(current => {
      const merged = [...current.filter(share => share.trim()), ...found.filter(share => !current.includes(share))].slice(0, 3)
      return [...merged, '', '', ''].slice(0, 3)
    })
  }

  const isWorking = busy || initializingBackendServices
  /** Backup shares, checked: two of the saved shares, pasted or scanned back, must restore this phrase. */
  const shareCheck = useMemo((): { tone: 'hint' | 'ok' | 'bad'; text: string } | null => {
    if (mode !== 'create' || createStep !== 'check' || backupMethod !== 'shares') return null
    const filled = shareInputs.filter(share => share.trim()).length
    if (filled < 2) return { tone: 'hint', text: filled === 1 ? t('greeter_share_check_one_in') : t('greeter_share_check_hint') }
    try {
      const recovered = recoverSecretFromShares(shareInputs)
      const same = recovered.kind === 'entropy' && normalizeRecoveryPhrase(recovered.mnemonic) === normalizeRecoveryPhrase(phrase)
      return same ? { tone: 'ok', text: t('greeter_share_check_ok') } : { tone: 'bad', text: t('greeter_share_check_other_backup') }
    } catch (problem) { return { tone: 'bad', text: (problem as Error).message } }
  }, [mode, createStep, backupMethod, shareInputs, phrase, t])
  const sharesChecked = shareCheck?.tone === 'ok'
  /** What the restore field holds, said as it is typed. */
  const check = useMemo((): { tone: 'hint' | 'ok' | 'bad'; text: string } => {
    const text = phrase.trim()
    if (!text) return { tone: 'hint', text: t('greeter_check_hint') }
    const words = countWords(text)
    if (!looksLikeHexKey(text) && !/^[0-9a-f]+$/i.test(text) && words < 12) return { tone: 'hint', text: words === 1 ? t('greeter_check_one_word_so_far') : t('greeter_check_words_so_far', { n: words }) }
    try {
      const secret = classifyImportInput(text, desktopV2 ?? false)
      return { tone: 'ok', text: secret.kind === 'phrase' ? t('greeter_check_valid_phrase', { n: words }) : (secret as any).source === 'desktop-v2-phrase' ? t('greeter_check_valid_desktop_v2_phrase', { n: words }) : t('greeter_check_valid_key') }
    } catch (problem) { return { tone: 'bad', text: (problem as Error).message } }
  }, [phrase, desktopV2, t])
  const welcome = ((mode === 'welcome' && !hasSavedWallet) || tryingOut) && !legacy
  /** The saved wallet is opening (or failed to): it stands on the page, over the livelier drifting lights. */
  const opening = !legacy && hasSavedWallet && mode === 'welcome' && !tryingOut
  const hexEntry = looksLikeHexKey(phrase)
  // New phrases are assumed (BSV Browser, BSV Wallet); a BSV Desktop 2 phrase is opted into.
  const desktopV2Selected = desktopV2 ?? false
  // ── Layout and keys ────────────────────────────────────────────────────────
  const restoring = mode === 'import' && !legacy
  const creating = mode === 'create' && !legacy && !tryingOut
  /** The deciding screens get an explainer column; the doing steps get one focused card. */
  const twoColumn = welcome || restoring || creating
  const goBack = () => {
    if (creating && createStep === 'check') { setCreateStep('show'); setError(''); return }
    setMode('welcome'); setPhrase(''); setError('')
  }
  const restoreReady = importMethod === 'phrase' ? !!phrase.trim() : importMethod === 'shares' ? shareInputs.filter(v => v.trim()).length >= 2 : false
  const primaryDisabled = isWorking || (hasSavedWallet && !manager) || (creating && !saved) || (creating && createStep === 'check' && (backupMethod === 'shares' ? !sharesChecked : !checkPassed)) || (restoring && !restoreReady)
  // Developer setting (Wallet settings → Advanced → Developer): skip the word / shares check.
  const skipCheck = creating && readSkipBackupCheck()
  const runPrimary = () => { if (creating && createStep === 'show' && !skipCheck) { setPicks({}); setShareInputs(['', '', '']); setCreateStep('check') } else void enterWallet() }
  const mac = isMacPlatform()
  const modEnter = mac ? '⌘↵' : 'Ctrl ↵'
  /**
   * The step's main button (and what went wrong), docked to the bottom of the window while the
   * rest scrolls under it, over a fade of the surface it sits on. Where everything fits, it just
   * sits under the content.
   */
  const dock = (surface: 'paper' | 'page', bleed: any = 0) => (theme: any) => {
    const bg = surface === 'paper' ? theme.palette.background.paper : theme.palette.background.default
    return { position: 'sticky', bottom: 0, zIndex: 2, display: 'flex', flexDirection: 'column', gap: 1.5,
      mx: bleed, px: bleed === 0 ? 0 : { xs: 2.5, sm: 4 }, pt: 2.5, pb: { xs: 2, sm: 3 },
      background: `linear-gradient(to top, ${bg} 78%, ${alpha(bg, 0)})` }
  }
  // "What is a recovery phrase?" (and shares, and data files) on Restore
  const [whatOpen, setWhatOpen] = useState(false)
  const [whyOpen, setWhyOpen] = useState(false)
  const TONAL = { color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillSecondary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fill } }

  // Raycast-style keys: Enter does the screen's main thing, Escape goes back. Buttons, links,
  // checkboxes and tabs keep Enter for themselves; a multi-line field keeps it for a new line,
  // so ⌘↵ / Ctrl+↵ submits from there. Escape in a field with text leaves the field first, so
  // a half-typed phrase isn't thrown away.
  const keys = useRef<{ enter?: () => void; escape?: () => void }>({})
  keys.current = {
    enter: welcome ? (tryingOut ? undefined : () => begin('create'))
      : creating && createStep === 'show' && backupMethod === 'phrase' && !revealed ? () => setRevealed(true)
      : creating && createStep === 'show' && backupMethod === 'shares' && !shares.length ? makeShares
      : (creating || restoring) && !primaryDisabled ? runPrimary
      : opening && startupError ? () => getWalletService().retrySavedWallet()
      : undefined,
    escape: (creating || restoring || mode === 'phone') && !isWorking ? goBack : undefined,
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || hasOpenOverlay()) return
      const target = event.target instanceof HTMLElement ? event.target : null
      const field = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') ? target as HTMLInputElement : null
      if (event.key === 'Escape') {
        if (field && field.type !== 'checkbox' && field.value) { field.blur(); return }
        if (keys.current.escape) { event.preventDefault(); keys.current.escape() }
        return
      }
      if (event.key !== 'Enter' || event.shiftKey || event.altKey) return
      const mod = event.metaKey || event.ctrlKey
      const role = target?.getAttribute('role')
      if (!mod && (target?.tagName === 'BUTTON' || target?.tagName === 'A' || target?.tagName === 'TEXTAREA' || field?.type === 'checkbox' || role === 'radio' || role === 'tab' || role === 'button')) return
      if (keys.current.enter) { event.preventDefault(); keys.current.enter() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Opening: real progress from the wallet service (read the saved wallet → open the keys → connect).
  const [lifecycle, setLifecycle] = useState(() => getWalletService().getSnapshot().lifecycle)
  useEffect(() => {
    if (!opening && !tryingOut) return
    const svc = getWalletService()
    const changed = (s: ReturnType<typeof svc.getSnapshot>) => setLifecycle(s.lifecycle)
    setLifecycle(svc.getSnapshot().lifecycle)
    svc.on('stateChanged', changed)
    return () => { svc.off('stateChanged', changed) }
  }, [opening, tryingOut])
  // Try out: what the button says while the new wallet opens (it stays on the welcome screen).
  const tryLabel = lifecycle === 'ready' ? t('greeter_try_out_almost_there') : t('greeter_try_out_setting_up')
  const openingStep = lifecycle === 'unconfigured' ? 0 : lifecycle === 'configured' ? 1 : 2

  // Back, as on the Terms page: a round arrow floating at the top left (below the macOS window
  // buttons), outside the card. Esc does the same.
  const backButton = <IconButton onClick={goBack} disabled={isWorking} aria-label={t('back_button')} aria-keyshortcuts="Escape"
    sx={theme => ({ position: 'fixed', top: mac ? 56 : 20, left: 20, zIndex: 3, width: 44, height: 44, WebkitAppRegion: 'no-drag',
      color: 'text.primary', bgcolor: theme.tokens.surfaceRaised, boxShadow: '0 4px 14px rgba(0, 0, 0, 0.14)', transition: 'transform 300ms ease, background-color 150ms',
      '&:hover': { bgcolor: theme.tokens.surfaceRaised, transform: 'translateX(-2px)' },
      '&.Mui-focusVisible': { outline: `2px solid ${theme.tokens.focusRing}`, outlineOffset: 2 } } as any)}><ArrowBackIcon /></IconButton>
  type ImportMethod = typeof importMethod
  const comesBackFor = (method: ImportMethod): ExplainerItem[] => [
    { icon: <PersonCircleOutlineIcon />, title: t('settings_v2_identity_title'), text: t('greeter_comes_back_identity_text') },
    { icon: <WalletOutlineIcon />, title: t('greeter_comes_back_money_title'), text: t('greeter_comes_back_money_text') },
    ...(method === 'phrase' ? [{ icon: <PeopleOutlineIcon />, title: t('greeter_comes_back_profiles_title'), text: t('greeter_profiles_same_order') }] : []),
    ...(method === 'file' ? [{ icon: <TimeOutlineIcon />, title: t('greeter_comes_back_history_title'), text: t('greeter_comes_back_history_text') }] : []),
  ]
  const restoreFromFor = (method: ImportMethod): ExplainerItem[] => method === 'phrase' ? [
    { icon: <MenuOutlineIcon />, title: t('greeter_restore_from_phrase_title'), text: t('greeter_restore_from_phrase_text') },
    { icon: <KeyOutlineIcon />, title: t('greeter_restore_from_key_title'), text: t('greeter_restore_from_key_text') },
  ] : method === 'shares' ? [
    { icon: <QrCodeOutlineIcon />, title: t('greeter_restore_from_shares_title'), text: t('greeter_restore_from_shares_text') },
    { icon: <LayersOutlineIcon />, title: t('greeter_restore_from_legacy_shares_title'), text: t('greeter_restore_from_legacy_shares_text') },
  ] : [
    { icon: <DocumentTextOutlineIcon />, title: t('greeter_restore_from_file_title'), text: t('greeter_restore_from_file_text') },
  ]

  // ── Save step: the phrase, or backup shares made from it ──────────────────
  const sharesView = createStep === 'show' && backupMethod === 'shares'
  const shareCard = (share: string, index: number) => <Stack key={share} direction="row" gap={2} alignItems="center" sx={{ p: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
    {/* QR codes stay dark on a white tile in both modes so they scan. */}
    <Box sx={{ p: 1, bgcolor: '#fff', borderRadius: 2, flexShrink: 0, lineHeight: 0 }}><QRCodeSVG value={share} size={88} level="M" role="img" aria-label={t('greeter_share_qr_aria', { n: index + 1 })} /></Box>
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Typography variant="subtitle2">{t('greeter_share_n_of_3', { n: index + 1 })}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontFamily: theme => theme.fonts.mono, overflowWrap: 'anywhere', mb: 1 }}>{share}</Typography>
      <Stack direction="row" gap={1}>
        <Button size="small" startIcon={<DownloadOutlineIcon />} onClick={() => void saveShareFile(share, index)} sx={{ borderRadius: 999, px: 1.5, ...TONAL }}>{t('trust_button_save')}</Button>
        <Button size="small" startIcon={<CopyOutlineIcon />} onClick={() => void copySecret(share, t('greeter_share_n_copied', { n: index + 1 }))} sx={{ borderRadius: 999, px: 1.5, ...TONAL }}>{t('activity_v2_copy_prefix')}</Button>
      </Stack>
    </Box>
  </Stack>

  /** "I saved it": right under the words (above Show / Copy), or under the shares. */
  const savedCheckbox = <FormControlLabel sx={{ mt: -1, alignSelf: 'center', mr: 0 }} control={<Checkbox checked={saved} disabled={backupMethod === 'phrase' ? !revealed : !shares.length} onChange={e => setSaved(e.target.checked)} />}
    label={<Typography variant="body2">{backupMethod === 'phrase' ? t('greeter_saved_phrase_confirm') : t('greeter_saved_shares_confirm')}</Typography>} />

  const createCard = <Paper elevation={0} sx={{ p: { xs: 2.5, sm: 4 }, bgcolor: 'background.paper', borderRadius: 4, boxShadow: theme => `0 20px 70px ${alpha(theme.palette.common.black, 0.045)}` }}>
    {backButton}
    {/* The step's mark sits in a tile beside its title, so it belongs to it. */}
    <Stack direction="row" alignItems="center" gap={1.75} sx={{ mb: 1.25 }}>
      <Box aria-hidden sx={{ width: 44, height: 44, borderRadius: 3, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'text.primary', bgcolor: theme => theme.tokens.fillSecondary }}><KeyOutlineIcon sx={{ fontSize: 22 }} /></Box>
      <Typography variant="h3" component="h1">{createStep === 'check' ? (backupMethod === 'shares' ? t('greeter_check_shares_title') : t('greeter_check_phrase_title')) : t('greeter_backup_title')}</Typography>
    </Stack>
    <Typography color="text.secondary" sx={{ mb: createStep === 'check' ? 3 : 0.5, maxWidth: '68ch', textWrap: 'balance' }}>{createStep === 'check' ? (backupMethod === 'shares' ? t('greeter_check_shares_body') : t('greeter_check_phrase_body')) : sharesView ? t('greeter_backup_shares_body') : t('greeter_backup_phrase_body')}</Typography>
    {/* Why the backup is on you: the wallet is yours alone, so there is no one to restore it for you. */}
    {createStep !== 'check' && <>
      <Button size="small" onClick={() => setWhyOpen(true)} sx={{ ml: -1, mb: 2.5, color: 'text.secondary', fontWeight: 600 }}>{t('greeter_why_q')}</Button>
      <BottomSheet open={whyOpen} onClose={() => setWhyOpen(false)} width="xs" title={t('greeter_why_q')} description={t('greeter_why_body')}
        actions={<Button variant="contained" size="large" fullWidth onClick={() => setWhyOpen(false)}>{t('rw_got_it')}</Button>}>
        <Stack component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {[t('greeter_why_p1'), t('greeter_why_p2'), t('greeter_why_p3'), t('greeter_why_p4')].map(point => (
            <Stack component="li" key={point} direction="row" gap={1.25} alignItems="flex-start">
              <Box aria-hidden sx={{ width: 6, height: 6, mt: '9px', flexShrink: 0, borderRadius: '50%', bgcolor: 'text.secondary' }} />
              <Typography variant="body2" sx={{ textWrap: 'pretty' }}>{point}</Typography>
            </Stack>
          ))}
        </Stack>
      </BottomSheet>
    </>}
    {createStep === 'check' && backupMethod === 'shares' ? (
      <Stack spacing={2}>
        <Button variant="outlined" startIcon={<ScanOutlineIcon />} onClick={() => setScanShares(true)} sx={{ alignSelf: 'flex-start', borderRadius: 999, px: 2 }}>{t('greeter_scan_shares')}</Button>
        {[0, 1].map(index => <TextField key={index} label={t('greeter_share_n', { n: index + 1 })} value={shareInputs[index]} onChange={e => setShareInputs(values => values.map((v, i) => i === index ? e.target.value : v))}
          multiline minRows={2} fullWidth autoComplete="off" autoFocus={index === 0} inputProps={{ spellCheck: false, 'aria-describedby': 'share-check' }} />)}
        <Stack id="share-check" role="status" direction="row" alignItems="center" gap={1} sx={{ px: 0.5, minHeight: 20, typography: 'caption', color: shareCheck?.tone === 'ok' ? 'success.main' : shareCheck?.tone === 'bad' ? 'error.main' : 'text.secondary' }}>
          {shareCheck?.tone === 'ok' && <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 16 }} />}
          <span>{shareCheck?.text}</span>
        </Stack>
      </Stack>
    ) : createStep === 'check' ? (
      <PhraseCheck questions={questions} picks={picks} onPick={(position, word) => setPicks(current => ({ ...current, [position]: word }))} />
    ) : (
      <Stack spacing={2.5}>
        <Tabs value={backupMethod} onChange={(_, value) => { setBackupMethod(value); setSaved(false); setError('') }} variant="fullWidth" sx={theme => ({ ...pillTabs(theme), alignSelf: 'stretch' })}>
          <Tab label={t('recover_password_input_label_mnemonic')} value="phrase" id="backup-tab-phrase" aria-controls="backup-tabpanel" />
          <Tab label={t('greeter_backup_shares')} value="shares" id="backup-tab-shares" aria-controls="backup-tabpanel" />
        </Tabs>
        <Stack spacing={2.5} role="tabpanel" id="backup-tabpanel" aria-labelledby={`backup-tab-${backupMethod}`}>
          {backupMethod === 'phrase' ? <>
            {/* Until the words are shown, the warning sits on top of them: read it, then show them. */}
            <Box sx={{ position: 'relative' }}>
              <RecoveryPhrase phrase={phrase} concealed={!revealed || away} />
              {!revealed && <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', p: 2, pointerEvents: 'none' }}>
                <Alert severity="warning" sx={theme => {
                  // The usual warning tint, laid over the card's own colour so the blurred words don't show through.
                  const tint = alpha(theme.tokens.warning, theme.palette.mode === 'dark' ? 0.16 : 0.09)
                  return { maxWidth: 420, backgroundColor: theme.palette.background.paper, backgroundImage: `linear-gradient(${tint}, ${tint})`, boxShadow: '0 12px 32px -12px rgba(0,0,0,0.45)', pointerEvents: 'auto' }
                }}>{t('greeter_warning_phrase')}</Alert>
              </Box>}
            </Box>
            {savedCheckbox}
            {/* Centred under the words: first Show (pinging, so it's found), then Copy and Save. */}
            {revealed
              ? <Stack direction="row" gap={1} justifyContent="center" flexWrap="wrap">
                  <Button startIcon={<CopyOutlineIcon />} onClick={() => void copySecret(phrase)} sx={{ borderRadius: 999, px: 2.25, ...TONAL }}>{phraseCopied ? t('copy_copied') : t('activity_v2_copy_prefix')}</Button>
                  <Button startIcon={<DownloadOutlineIcon />} onClick={() => void savePhraseFile()} sx={{ borderRadius: 999, px: 2.25, ...TONAL }}>{t('greeter_save_as_file')}</Button>
                </Stack>
              : <Box sx={{ alignSelf: 'center', position: 'relative', borderRadius: 999,
                  '&::before, &::after': { content: '""', position: 'absolute', inset: 0, borderRadius: 'inherit', border: '2px solid', borderColor: 'text.primary', pointerEvents: 'none', animation: 'phrasePing 2.2s cubic-bezier(0, 0, 0.2, 1) infinite' }, '&::after': { animationDelay: '1.1s' },
                  '@keyframes phrasePing': { '0%': { transform: 'scale(1)', opacity: 0.45 }, '80%, 100%': { transform: 'scale(1.35, 1.7)', opacity: 0 } },
                  '@media (prefers-reduced-motion: reduce)': { '&::before, &::after': { animation: 'none', opacity: 0 } } }}>
                  <Button variant="contained" startIcon={<EyeOutlineIcon />} onClick={() => setRevealed(true)} aria-keyshortcuts="Enter" sx={{ borderRadius: 999, px: 2.5 }}>{t('greeter_show_phrase')}<KeyCap>↵</KeyCap></Button>
                </Box>}
          </> : shares.length === 0 ? (
            <Stack alignItems="center" spacing={1.5} sx={{ py: 3, px: 2, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, textAlign: 'center' }}>
              <LayersOutlineIcon aria-hidden="true" sx={{ fontSize: 32, color: 'text.secondary' }} />
              <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '40ch', textWrap: 'balance' }}>{t('greeter_shares_intro')}</Typography>
              <Button variant="contained" startIcon={<LayersOutlineIcon />} onClick={makeShares} aria-keyshortcuts="Enter" sx={{ borderRadius: 999, px: 2.5 }}>{t('greeter_create_shares')}<KeyCap>↵</KeyCap></Button>
            </Stack>
          ) : (
            <Stack spacing={1} sx={{ transition: 'filter 320ms ease', ...(away && { filter: 'blur(8px)', userSelect: 'none' }) }} aria-hidden={away || undefined}>
              {shares.map(shareCard)}
            </Stack>
          )}
          {backupMethod === 'shares' && savedCheckbox}
          {/* Confirms a copy to screen readers (WCAG 4.1.3). */}
          <Box role="status" sx={visuallyHidden}>{phraseCopied ? t('a11y_phrase_copied') : ''}</Box>
          {backupMethod === 'shares' && <Alert severity="warning">{t('greeter_warning_shares')}</Alert>}
        </Stack>
      </Stack>
    )}
    <Box sx={theme => ({ ...dock('paper', { xs: -2.5, sm: -4 })(theme), mt: 1, mb: { xs: -2.5, sm: -4 }, borderRadius: '0 0 16px 16px' })}>
    {error && <Alert severity="error">{error}</Alert>}
    <Button variant="contained" fullWidth size="large" onClick={runPrimary} disabled={primaryDisabled} aria-keyshortcuts="Enter" endIcon={isWorking ? undefined : <ArrowForwardIcon />}>
      {isWorking ? <CircularProgress size={22} color="inherit" aria-label={t('a11y_working')} /> : <>{createStep === 'check' || skipCheck ? t('greeter_open_my_wallet') : t('first_run_continue')}{(createStep === 'check' || (backupMethod === 'phrase' ? revealed : shares.length > 0)) && <KeyCap>↵</KeyCap>}</>}
    </Button>
    {/* Skipping is allowed; Home then keeps a "Back up your wallet" reminder until it's done. */}
    {createStep === 'check' && <Button fullWidth onClick={() => void enterWallet()} disabled={isWorking} sx={{ mt: -0.5, color: 'text.secondary' }}>{t('greeter_skip_for_now')}</Button>}
    </Box>
    {createStep === 'show' && skipCheck && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.25, textAlign: 'center' }}>{t('dev_skip_backup_check_note')}</Typography>}
  </Paper>

  /** The right-hand column while backing up: what each way is good for, and what to watch out for. */
  const backupAside = <ExplainerPanel live groups={createStep === 'check' && backupMethod === 'shares' ? [
    { heading: t('greeter_why_check'), items: [
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_why_check_shares_risk_title'), text: t('greeter_why_check_shares_risk_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_why_check_shares_proof_title'), text: t('greeter_why_check_shares_proof_text') },
    ] },
  ] : createStep === 'check' ? [
    { heading: t('greeter_why_check'), items: [
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_why_check_phrase_risk_title'), text: t('greeter_why_check_phrase_risk_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_why_check_phrase_proof_title'), text: t('greeter_why_check_phrase_proof_text') },
    ] },
  ] : backupMethod === 'phrase' ? [
    { heading: t('greeter_good_for'), items: [
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_phrase_good_everywhere_title'), text: t('greeter_phrase_good_everywhere_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_phrase_good_paper_title'), text: t('greeter_phrase_good_paper_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_phrase_good_profiles_title'), text: t('greeter_profiles_same_order') },
    ] },
    { heading: t('greeter_watch_out_for'), items: [
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_phrase_watch_single_title'), text: t('greeter_phrase_watch_single_text') },
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_phrase_watch_finder_title'), text: t('greeter_phrase_watch_finder_text') },
    ] },
  ] : [
    { heading: t('greeter_good_for'), items: [
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_shares_good_lose_one_title'), text: t('greeter_shares_good_lose_one_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_shares_good_alone_title'), text: t('greeter_shares_good_alone_text') },
      { icon: <CheckmarkCircleOutlineIcon />, tone: 'good' as const, title: t('greeter_shares_good_scan_title'), text: t('greeter_shares_good_scan_text') },
    ] },
    { heading: t('greeter_watch_out_for'), items: [
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_shares_watch_places_title'), text: t('greeter_shares_watch_places_text') },
      { icon: <AlertCircleOutlineIcon />, tone: 'watch' as const, title: t('greeter_shares_watch_apps_title'), text: t('greeter_shares_watch_apps_text') },
    ] },
  ]} />

  const restoreMain = <Stack spacing={2.5}>
    <BottomSheet open={whatOpen} onClose={() => setWhatOpen(false)} width="xs" title={t(`rw_${importMethod}_q`)} description={t(`rw_${importMethod}_body`)}
      actions={<Button variant="contained" size="large" fullWidth onClick={() => setWhatOpen(false)}>{t('rw_got_it')}</Button>}>
      <Stack component="ul" gap={1.25} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {[t(`rw_${importMethod}_p1`), t(`rw_${importMethod}_p2`)].map(point => (
          <Stack component="li" key={point} direction="row" gap={1.25} alignItems="flex-start">
            <Box aria-hidden sx={{ width: 6, height: 6, mt: '9px', flexShrink: 0, borderRadius: '50%', bgcolor: 'text.secondary' }} />
            <Typography variant="body2" sx={{ textWrap: 'pretty' }}>{point}</Typography>
          </Stack>
        ))}
      </Stack>
    </BottomSheet>
    {backButton}
    <Box>
      <Typography variant="h2" component="h1" sx={{ mb: 1 }}>{t('greeter_restore_title')}</Typography>
      {/* The three ways in, the one on the tab below in the text colour and bold. */}
      <Typography color="text.secondary" sx={{ maxWidth: '44ch', textWrap: 'balance' }}>
        <Trans i18nKey="greeter_restore_body" components={{
          phrase: <Box component="span" sx={importMethod === 'phrase' ? { color: 'text.primary', fontWeight: 600 } : undefined} />,
          shares: <Box component="span" sx={importMethod === 'shares' ? { color: 'text.primary', fontWeight: 600 } : undefined} />,
          file: <Box component="span" sx={importMethod === 'file' ? { color: 'text.primary', fontWeight: 600 } : undefined} />,
        }} />
      </Typography>
      {/* The wallet is on the phone already: copying it brings its history too, not only the keys. */}
      {!hasSavedWallet && <Button size="small" startIcon={<PhonePortraitOutlineIcon />} onClick={() => { setError(''); setPhrase(''); setMode('phone') }} sx={{ mt: 1, ml: -1, fontWeight: 600 }}>{t('greeter_restore_from_phone')}</Button>}
    </Box>
    <Tabs value={importMethod} onChange={(_, value) => { setImportMethod(value); setError('') }} variant="fullWidth" sx={theme => ({ ...pillTabs(theme), alignSelf: 'stretch', '& .MuiTab-root': { whiteSpace: 'nowrap', minWidth: 0, px: 1.5 } })}><Tab label={t('recover_password_input_label_mnemonic')} value="phrase" id="import-tab-phrase" aria-controls="import-tabpanel" /><Tab label={t('greeter_backup_shares')} value="shares" id="import-tab-shares" aria-controls="import-tabpanel" /><Tab label={t('greeter_restore_tab_file')} value="file" id="import-tab-file" aria-controls="import-tabpanel" /></Tabs>
    {/* What the chosen way in is, in a few plain lines (a sheet). */}
    <Button size="small" onClick={() => setWhatOpen(true)} sx={{ alignSelf: 'center', color: 'text.secondary', fontWeight: 600, mt: '12px !important', mb: '-8px !important' }}>{t(`rw_${importMethod}_q`)}</Button>
    {/* All three panels share one spot; only the chosen one shows. The panel keeps the height of the
        tallest, so switching tabs doesn't move anything on the page. */}
    <Box role="tabpanel" id="import-tabpanel" aria-labelledby={`import-tab-${importMethod}`} sx={{ display: 'grid' }}>
      {(['phrase', 'shares', 'file'] as const).map(m => <Stack key={m} spacing={2.5} aria-hidden={m !== importMethod || undefined} {...(m !== importMethod ? { inert: '' } as any : {})}
        sx={{ gridArea: '1 / 1', alignSelf: 'start', visibility: m === importMethod ? 'visible' : 'hidden' }}>
      {m === 'file' ? (
        <Stack alignItems="center" spacing={1.5} sx={{ py: 3, px: 2, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, textAlign: 'center' }}>
          <DocumentTextOutlineIcon aria-hidden="true" sx={{ fontSize: 32, color: 'text.secondary' }} />
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '42ch', textWrap: 'balance' }}>{t('greeter_restore_file_body')}</Typography>
          <Button variant="contained" component={RouterLink} to="/recovery/wallet-data" startIcon={<DocumentTextOutlineIcon />} sx={{ borderRadius: 999, px: 2.5 }}>{t('greeter_open_data_file')}</Button>
        </Stack>
      ) : m === 'phrase' ? <>
        <TextField label={t('greeter_restore_field_label')} value={phrase} onChange={e => setPhrase(e.target.value)} multiline={!hexEntry} minRows={hexEntry ? undefined : 3} fullWidth autoFocus placeholder={t('greeter_restore_field_placeholder')} autoComplete="off" inputProps={{ spellCheck: false, autoCapitalize: 'none', 'aria-describedby': 'import-check', 'aria-keyshortcuts': mac ? 'Meta+Enter' : 'Control+Enter' }}
          InputProps={{ endAdornment: !phrase && <Button size="small" startIcon={<ClipboardOutlineIcon />} onClick={async () => { try { const text = await navigator.clipboard.readText(); if (text) setPhrase(text.trim()) } catch { /* the field still takes a paste */ } }} sx={{ alignSelf: 'flex-start', borderRadius: 999, ...TONAL, px: 2.25 }}>{t('greeter_paste')}</Button> }} />
        {/* A live check as the words go in: how many so far, then whether they make a valid phrase or key. */}
        <Stack id="import-check" role="status" direction="row" alignItems="center" gap={1} sx={{ mt: -1.5, px: 1.75, minHeight: 20, typography: 'caption', color: check.tone === 'ok' ? 'success.main' : check.tone === 'bad' ? 'error.main' : 'text.secondary' }}>
          {check.tone === 'ok' && <CheckmarkCircleIcon aria-hidden="true" sx={{ fontSize: 16 }} />}
          {/* Nothing until something is typed: the field's placeholder already says what goes in. */}
          {phrase.trim() && <span>{check.text}</span>}
        </Stack>
        {/* Assumed to be a new phrase; an old BSV Desktop 2 phrase opens a different wallet, so it's an opt-in, explained behind the (i). */}
        {!hasSavedWallet && !hexEntry && countWords(phrase) >= 12 && <Stack direction="row" alignItems="center" sx={{ mt: '4px !important' }}>
          <FormControlLabel sx={{ mr: 0 }} control={<Checkbox checked={desktopV2Selected} onChange={e => setDesktopV2(e.target.checked)} />} label={<Typography variant="body2">{t('greeter_desktop_v2_label')}</Typography>} />
          <InfoPopover label={t('greeter_desktop_v2_info_label')} title={t('greeter_desktop_v2_label')}><p>{t('greeter_desktop_v2_info')}</p></InfoPopover>
        </Stack>}
      </> : <>
        {/* Two ways in besides pasting: scan the QR codes, or open the saved share files (any number at once). */}
        <Stack direction="row" gap={1} sx={{ '& > *': { flex: '1 1 0' } }}>
          <Button variant="outlined" startIcon={<ScanOutlineIcon />} onClick={() => setScanShares(true)}>{t('greeter_scan_backup_shares')}</Button>
          <Button variant="outlined" component="label" startIcon={<DocumentTextOutlineIcon />}>{t('greeter_open_share_files')}
            <input type="file" hidden multiple accept=".txt,text/plain" onChange={event => { void openShareFiles(event.target.files); event.target.value = '' }} />
          </Button>
        </Stack>
        {/* Or type or paste the shares in: a divider with its words in the middle, as on the unlock screen. */}
        <Stack direction="row" alignItems="center" gap={1.5} role="separator" aria-label={t('greeter_or_paste')}>
          <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
          <Typography aria-hidden="true" variant="caption" color="text.secondary">{t('greeter_or_paste')}</Typography>
          <Box aria-hidden="true" sx={{ flex: 1, height: '1px', bgcolor: 'divider' }} />
        </Stack>
        {shareInputs.map((share, index) => <TextField key={index} label={index === 2 ? t('greeter_backup_share_n_optional', { n: index + 1 }) : t('greeter_backup_share_n', { n: index + 1 })} value={share} onChange={e => setShareInputs(values => values.map((v, i) => i === index ? e.target.value : v))} multiline minRows={2} fullWidth autoComplete="off" inputProps={{ spellCheck: false }} />)}
        <Typography variant="caption" color="text.secondary">{t('greeter_restore_shares_hint')}</Typography>
      </>}
        {/* What went wrong and Restore, right under this tab's own content (not at the foot of the tallest tab). */}
        {m === 'file' && m === importMethod && error && <Alert severity="error">{error}</Alert>}
        {m !== 'file' && <Box sx={dock('page')}>
        {m === importMethod && error && <Alert severity="error">{error}</Alert>}
        <Button variant="contained" fullWidth size="large" onClick={runPrimary} disabled={primaryDisabled} aria-keyshortcuts={mac ? 'Meta+Enter Enter' : 'Control+Enter Enter'} endIcon={isWorking ? undefined : <ArrowForwardIcon />}>
          {isWorking ? <CircularProgress size={22} color="inherit" aria-label={t('a11y_working')} /> : <>{t('greeter_restore_button')}<KeyCap>{hexEntry || importMethod === 'shares' ? '↵' : modEnter}</KeyCap></>}
        </Button>
        </Box>}
      </Stack>)}
    </Box>
  </Stack>

  // One centred column: the key turning in its lock (or what went wrong), the words, then the steps.
  const openingSteps = [t('greeter_opening_step_read'), t('greeter_opening_step_keys'), t('greeter_opening_step_connect')]
  const openingMain = <Stack alignItems="center" spacing={3} sx={{ textAlign: 'center', mx: 'auto', maxWidth: 480 }}>
    {startupError ? <ErrorArt /> : <Box role="progressbar" aria-label={t('greeter_opening_title')} aria-valuemin={1} aria-valuemax={openingSteps.length} aria-valuenow={openingStep + 1} aria-valuetext={openingSteps[openingStep]}><KeyTurnArt /></Box>}
    <Box>
      <Typography variant="h1" sx={{ mb: startupError ? 1.5 : 0 }}>{startupError ? t('greeter_opening_failed_title') : t('greeter_opening_title')}</Typography>
      {/* While opening, the title and the step below say enough; if it failed, what happened. */}
      {startupError && <Typography color="text.secondary" sx={{ maxWidth: '44ch', mx: 'auto', textWrap: 'pretty' }}>{t('greeter_opening_failed_body')}</Typography>}
    </Box>
    {/* One step at a time, the one being done now. */}
    {!startupError && <ProgressSteps label={t('greeter_opening_title')} current={openingStep} steps={openingSteps} />}
    {startupError && <>
      <Alert severity="error" sx={{ alignSelf: 'stretch', textAlign: 'start' }}>{startupError}</Alert>
      <Stack spacing={1.25} sx={{ width: '100%', maxWidth: 340 }}>
        <Button fullWidth variant="contained" size="large" onClick={() => getWalletService().retrySavedWallet()} aria-keyshortcuts="Enter">{t('try_again')}<KeyCap>↵</KeyCap></Button>
        {loginType === 'mnemonic' && <Button fullWidth size="large" onClick={() => setMode('import')} sx={TONAL}>{t('greeter_use_recovery_phrase')}</Button>}
        <Button fullWidth size="large" component={RouterLink} to="/recovery/wallet-data" sx={TONAL}>{t('greeter_open_data_files')}</Button>
      </Stack>
    </>}
    {error && <Alert severity="error" sx={{ alignSelf: 'stretch', textAlign: 'start' }}>{error}</Alert>}
  </Stack>

  // Only the version here: the terms are agreed to under the welcome buttons and kept in Settings → Help.
  const footerLinks = <Typography variant="caption">v{appVersion}</Typography>

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default', pb: 0 }}>
      {/* The onboarding's drifting lights on every screen of this flow; livelier while the wallet opens. */}
      <DriftBackground speed={opening ? 3 : 1} />
      <OfflineBanner />
      {/* The wordmark, centred (clear of the macOS traffic lights); the window can be dragged from this strip. */}
      <Box component="header" sx={{ position: 'relative', zIndex: 1, px: { xs: 3, sm: 5 }, py: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.25, ...dragRegion }}>
        {/* The mark turns very slowly clockwise (once a minute); still with reduced motion. */}
        <Box aria-hidden sx={{ display: 'grid', placeItems: 'center', height: 38, width: 38, flexShrink: 0, color: 'primary.main',
          animation: 'greeterLogoTurn 60s linear infinite', '@keyframes greeterLogoTurn': { from: { transform: 'rotate(0deg)' }, to: { transform: 'rotate(360deg)' } },
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }}><AppLogo size={38} color="currentColor" /></Box>
        <Typography variant="h5" component="p">BSV Browser</Typography>
      </Box>
      <Container component="main" maxWidth={twoColumn ? 'lg' : 'sm'} sx={{ position: 'relative', zIndex: welcome ? 2 : 1, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', py: welcome ? { xs: 1, md: 5 } : 5, px: { xs: 3, sm: 5 } }}>
        {legacy ? (
          <Paper elevation={0} sx={{ p: { xs: 2.5, sm: 4.5 }, bgcolor: 'background.paper', borderRadius: 4, boxShadow: theme => `0 20px 70px ${alpha(theme.palette.common.black, 0.045)}` }}>
            <LegacyUnlock onReady={() => history.replace('/dashboard')} />
          </Paper>
        ) : opening ? (
          openingMain
        ) : welcome ? (
          <TwoColumn balanced
            main={<Stack alignItems={{ xs: 'center', md: 'flex-start' }} sx={{ textAlign: { xs: 'center', md: 'left' } }}>
              {DEFAULT_CHAIN === 'ttn' && <Typography role="status" variant="subtitle2" sx={{ mb: 1 }}>Terra testnet · Separate test wallet</Typography>}
              <Typography variant="h1" sx={{ mb: 1.5, textWrap: 'balance' }}>{t('greeter_welcome_title_start')}{' '}<Box component="span" sx={{ whiteSpace: 'nowrap' }}>{t('greeter_welcome_title_end')}</Box></Typography>
              <Typography color="text.secondary" sx={{ mb: 4, maxWidth: 460, textWrap: 'balance' }}>{t('greeter_welcome_body')}</Typography>
              {/* The choice sits right under the title and its line, in one column too, with room below it. */}
              <Box sx={{ width: '100%', mb: { xs: 4, md: 0 } }}>
              <Stack spacing={1.25} sx={{ width: '100%', maxWidth: 340, mx: { xs: 'auto', md: 0 } }}>
                <Button fullWidth variant="contained" size="large" onClick={() => begin('create')} onPointerEnter={() => prepareNewWallet()} onFocus={() => prepareNewWallet()} disabled={!!tryingOut} aria-keyshortcuts="Enter">{t('greeter_create_wallet')}<KeyCap>↵</KeyCap></Button>
                <Button fullWidth size="large" onClick={() => begin('import')} disabled={!!tryingOut} sx={TONAL}>{t('greeter_have_wallet')}</Button>
                {/* Copy from phone (docs/copy-to-phone.md §3.2): the phone sends its wallet here, over the local network. */}
                <Button fullWidth size="large" onClick={() => { setError(''); setMode('phone') }} disabled={!!tryingOut} sx={TONAL}>{t('greeter_from_phone')}</Button>
                {/* Straight in with a new, empty wallet; backing it up can wait (Home keeps reminding). Test coins
                    are offered inside the wallet, on Home's try-out card. */}
                <Button size="small" onClick={() => { setTryingOut(true); begin('create') }} onPointerEnter={() => prepareNewWallet()} onFocus={() => prepareNewWallet()} disabled={!!tryingOut}
                  sx={{ alignSelf: 'center', mt: 0.25, color: 'text.secondary', fontWeight: 500, textDecoration: 'underline', textUnderlineOffset: '3px', textDecorationColor: theme => alpha(theme.palette.text.secondary, 0.4), '&:hover': { bgcolor: 'transparent', textDecorationColor: 'currentColor' } }}>
                  {tryingOut ? <><CircularProgress size={14} color="inherit" aria-hidden="true" sx={{ mr: 1 }} />{tryLabel}</> : t('greeter_try_out')}
                </Button>
                <Box role="status" sx={visuallyHidden}>{tryingOut ? tryLabel : ''}</Box>
                {/* Agreeing to the terms, by going on: one quiet line, the documents linked. */}
                <Typography variant="caption" component="p" color="text.secondary" sx={{ pt: 1, textAlign: 'center', textWrap: 'balance' }}>
                  <Trans i18nKey="greeter_terms_consent" components={{
                    terms: <Link component={RouterLink} to="/usage" color="inherit" underline="always" />,
                    privacy: <Link component={RouterLink} to="/privacy" color="inherit" underline="always" />,
                  }} />
                </Typography>
              </Stack>
              {/* The page's footer, at the bottom of the docked bar in one column. */}
              </Box>
              {error && <Alert severity="error" sx={{ mt: 2, alignSelf: 'stretch' }}>{error}</Alert>}
            </Stack>}
            aside={<ExplainerPanel bare listOnWide art={<BrowserSignArt />} inline groups={[{ items: [
              // Longest line first, so the three stack into a tidy taper under the picture.
              { icon: null, title: t('greeter_welcome_pay_title'), text: t('greeter_welcome_pay_text') },
              { icon: null, title: t('greeter_welcome_approve_title'), text: t('greeter_welcome_approve_text') },
              { icon: null, title: t('greeter_welcome_keys_title'), text: t('greeter_welcome_keys_text') },
            ] }]} />} />
        ) : mode === 'phone' && !legacy ? (
          <Box sx={{ maxWidth: 640, mx: 'auto', width: '100%' }}>
            {backButton}
            <Paper elevation={0} sx={{ p: { xs: 2.5, sm: 4.5 }, bgcolor: 'background.paper', borderRadius: 4, boxShadow: theme => `0 20px 70px ${alpha(theme.palette.common.black, 0.045)}` }}>
              <CopyFromPhone onReceived={openCopiedWallet} />
            </Paper>
          </Box>
        ) : restoring ? (
          <TwoColumn balanced asideTop={2.5} main={restoreMain} aside={
            // The three explainers in one spot as well, so this column keeps its height too.
            <Box sx={{ display: 'grid' }}>
              {(['phrase', 'shares', 'file'] as const).map(m => <Box key={m} aria-hidden={m !== importMethod || undefined} sx={{ gridArea: '1 / 1', display: 'flex', flexDirection: 'column', '& > aside': { flex: 1 }, visibility: m === importMethod ? 'visible' : 'hidden' }}>
                <ExplainerPanel live={m === importMethod} art={<RestoreArt source={m} />} groups={[
                  { heading: t('greeter_restore_what_you_can_use'), items: restoreFromFor(m) },
                  { heading: t('greeter_restore_what_comes_back'), items: comesBackFor(m) },
                ]} />
              </Box>)}
            </Box>} />
        ) : <TwoColumn wideMain main={createCard} aside={backupAside} />}
      </Container>
      {/* On the one-column welcome this sits in the docked bar instead, at the very bottom. */}
      <Stack component="footer" direction="row" spacing={2} justifyContent="center" sx={{ position: 'relative', zIndex: 1, pb: 3, color: 'text.secondary', display: 'flex' }}>{footerLinks}</Stack>
      <QrScanner open={scanShares} onClose={() => setScanShares(false)} onRead={collectShare} continuous title={t('greeter_scan_backup_shares')} description={t('greeter_scanner_description')} progress={t('greeter_scanner_progress', { n: shareInputs.filter(s => s.trim()).length })} />
    </Box>
  )
}

function LegacyUnlock({ onReady }: { onReady: () => void }) {
  const { managers, loginType, saveEnhancedSnapshot } = useContext(WalletContext)
  const manager: any = managers.walletManager
  const startupError = getWalletService().startupError
  const [phrase, setPhrase] = useState('')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [step, setStep] = useState<'key' | 'code' | 'password'>('key')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { t } = useTranslation()
  const wab = loginType === 'wab'
  // Only link flows this login type's manager can run (#88).
  const recovery = recoveryOptionsFor(loginType)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      if (!manager) throw new Error(t('greeter_error_still_getting_ready'))
      if (step === 'key') {
        if (wab) { await manager.startAuth({ phoneNumber: phone }); setStep('code') }
        else { await manager.providePresentationKey(derivePresentationKeyFromMnemonic(phrase)); setStep('password') }
      } else if (step === 'code') { await manager.completeAuth({ phoneNumber: phone, otp: code }); setStep('password') }
      else {
        await manager.providePassword(password)
        if (!manager.authenticated) throw new Error(t('greeter_legacy_error_unlock'))
        secrets.setSnapshot(saveEnhancedSnapshot()); onReady()
      }
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return <Stack component="form" onSubmit={submit} spacing={2.5}>
    <Typography variant="h3" component="h1">{t('greeter_legacy_title')}</Typography>
    <Typography color="text.secondary">{t('greeter_legacy_body')}</Typography>
    {step === 'key' && (wab ? <TextField label={t('greeter_legacy_phone')} value={phone} onChange={e => setPhone(e.target.value)} autoComplete="tel" required /> : <TextField label={t('greeter_legacy_presentation_phrase')} value={phrase} onChange={e => setPhrase(e.target.value)} multiline rows={3} autoComplete="off" inputProps={{ spellCheck: false, autoCapitalize: 'none' }} required />)}
    {step === 'code' && <TextField label={t('greeter_legacy_code')} value={code} onChange={e => setCode(e.target.value)} autoComplete="one-time-code" inputProps={{ inputMode: 'numeric' }} required />}
    {step === 'password' && <TextField label={t('greeter_legacy_password')} value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="current-password" required />}
    {(error || startupError) && <Alert severity="error">{error || startupError}</Alert>}
    {startupError && <Button onClick={() => getWalletService().retrySavedWallet()} disabled={busy}>{t('try_again')}</Button>}
    <Button variant="contained" type="submit" disabled={busy || !manager} size="large">{busy ? <CircularProgress size={20} color="inherit" aria-label={t('a11y_working')} /> : step === 'password' ? t('greeter_legacy_unlock') : t('first_run_continue')}</Button>
    <Stack direction="row" spacing={1} justifyContent="center">{recovery.includes('password') && <Button component={RouterLink} to="/recovery/password" size="small">{t('greeter_legacy_recover_password')}</Button>}{recovery.includes('presentation-key') && <Button component={RouterLink} to="/recovery/presentation-key" size="small">{t('greeter_legacy_recover_credentials')}</Button>}</Stack>
    <Button component={RouterLink} to="/recovery/wallet-data" size="small">{t('greeter_open_data_files')}</Button>
  </Stack>
}
