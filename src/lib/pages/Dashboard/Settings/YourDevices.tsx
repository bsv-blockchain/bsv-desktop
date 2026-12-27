import { groupedIdentifier, isIdentifier } from '../../../components/sigil/identityDisplay'
/**
 * Settings → Your devices (docs/copy-to-phone.md §3.1): the phones this wallet was copied to, and
 * Copy to phone.
 *
 * The flow, in one sheet:
 *  1. choose profiles (skipped with only one);
 *  2. confirm it's you (password or Touch ID);
 *  3. the code, with three steps beside it; it renews every minute and is hidden from screenshots
 *     and screen sharing where the OS allows (a warning on Linux, which can't);
 *  4. "Does your phone show 4719?": Send or Not my phone;
 *  5. copying, then done.
 * "Your devices" is only a list on this computer: no pairing is kept, every copy scans again.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, Checkbox, FormControlLabel, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../../WalletContext'
import BottomSheet from '../../../components/BottomSheet'
import { useReauth } from '../../../components/ReauthSheet'
import { CopyArt, type CopyArtMode } from '../../../components/art/CopyArt'
import { ArrowBackIcon, ChevronForwardIcon, DownloadOutlineIcon, PhonePortraitOutlineIcon } from '../../../components/icons'
import WalletAvatar from '../../../components/WalletAvatar'
import * as secrets from '../../../services/secrets'
import { announceLocalDataChange, collectLocalData } from '../../../services/localData'
import { readProfileColor } from '../../../services/walletColors'
import { relativeTime } from '../Apps/appsModel'
import { startCopyToPhone, type CopyToPhoneControl, type CopyToPhoneState } from '../../../services/walletCopy/desktopSender'
import { keepTogether, readDevices, rememberDevice, type CopiedDevice } from '../../../services/walletCopy/devices'
import { applyPhoneBundle } from '../../../services/walletCopy/phoneBundle'
import type { ReceivedWallet } from '../../../services/walletCopy/desktopReceiver'
import { MnemonicProfileWalletManager } from '../../../services/MnemonicProfileWalletManager'
import { WALLET_PROFILES_CHANGED_EVENT } from '../../../navigation/useProfileCount'
import CopyFromPhone from '../../Greeter/CopyFromPhone'
import CopyHelpSheet from '../../../components/walletCopy/CopyHelpSheet'
import OsPromptHint from '../../../components/walletCopy/OsPromptHint'
import CopyProgress from '../../../components/walletCopy/CopyProgress'
import { COPY_FILE_NAME, fileCode, makeCopyFile, type MadeCopyFile } from '../../../services/walletCopy/desktopFile'
import { copyScreenProtection } from '../../../utils/contentProtection'

/** after this long with the code up and no phone, offer the file instead (docs §3.1) */
const OFFER_FILE_AFTER_MS = 20_000

/** Copy with a file: making it, saved (its code up, or hidden again), or failed */
type FileState =
  | { phase: 'making', records: number, total?: number }
  | { phase: 'unsaved', made: MadeCopyFile }
  | { phase: 'code', made: MadeCopyFile, fileName: string, qr: string, expiresAt: number, protected: boolean, deleted?: boolean }
  | { phase: 'hidden', made: MadeCopyFile, fileName: string, deleted?: boolean }
  | { phase: 'error' }

const short = (key: string) => key && isIdentifier(key) ? groupedIdentifier(key) : key ? `${key.slice(0, 6)}…${key.slice(-6)}` : ''
const backSx = { color: 'text.secondary', marginInlineStart: -1, mb: 2, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } } as const

export default function YourDevices () {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { loginType, activeProfile, managers, chain, saveEnhancedSnapshot } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey || ''
  const profiles = profilesOf(managers.walletManager, activeProfile?.name || '', identityKey, chain)
  // Profiles removed on this wallet: a copy keeps them removed on the other device.
  const removed: number[] = (managers.walletManager as any)?.removedIndices?.() ?? []
  /** the wallet's own identity (profile 0): the device list and Copy from phone are per wallet */
  const walletKey = profiles.find(p => p.index === 0)?.identityKey || identityKey
  const [devices, setDevices] = useState<CopiedDevice[]>(() => readDevices(walletKey))
  const [open, setOpen] = useState<'to' | 'from' | null>(null)
  useEffect(() => setDevices(readDevices(walletKey)), [walletKey, open])
  const phraseWallet = loginType === 'mnemonic' && !!secrets.getMnemonic()?.trim()

  /** Copy from phone into this wallet: new profiles join (names here stay), settings merge in. */
  const mergeFromPhone = async (copied: ReceivedWallet) => {
    const manager: any = managers.walletManager
    if (manager instanceof MnemonicProfileWalletManager) {
      const before = manager.profileRecords().length
      manager.adoptProfiles(copied.offer.profiles.map(p => ({ index: p.index, name: p.name })), { keepNames: true, keepActive: true, removed: copied.offer.removed ?? [], network: copied.chain })
      if (manager.profileRecords().length !== before) {
        await secrets.persistSnapshot(saveEnhancedSnapshot())
        window.dispatchEvent(new Event(WALLET_PROFILES_CHANGED_EVENT))
      }
    }
    try { applyPhoneBundle(copied.bundle, copied.offer.profiles, copied.chain); announceLocalDataChange() } catch { /* settings are a convenience */ }
    rememberDevice(walletKey, { name: copied.peer.name, platform: copied.peer.platform, lastCopiedAt: Date.now(), direction: 'from' })
    // the records went straight into storage: let the pages read them again
    window.dispatchEvent(new Event('balance-changed'))
  }

  const actions = [
    { key: 'to' as const, Icon: PhonePortraitOutlineIcon, title: t('copy_to_phone'), text: t('copy_to_phone_text') },
    { key: 'from' as const, Icon: DownloadOutlineIcon, title: t('copy_from_phone'), text: t('copy_from_phone_text') },
  ]

  return (
    <Box sx={{ maxWidth: 880 }}>
      <Button component={RouterLink} to="/dashboard/wallet-settings" size="small" startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={backSx}>{t('wallet_settings_back')}</Button>
      <Typography variant="h1" sx={{ textWrap: 'balance', mb: 1 }}>{t('copy_devices_title')}</Typography>
      <Typography color="text.secondary" sx={{ textWrap: 'balance', mb: 4, maxWidth: '60ch' }}>{t('copy_devices_subtitle')}</Typography>

      <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
        <Box sx={{ display: 'flex', justifyContent: 'center', pt: 3, pb: 1 }}><CopyArt mode="intro" scale={0.8} /></Box>
        {phraseWallet
          ? <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {actions.map(({ key, Icon, title, text }) => (
                <Box component="li" key={key} sx={{ borderTop: theme => `1px solid ${theme.tokens.hairline}` }}>
                  <ButtonBase onClick={() => setOpen(key)} sx={{ width: '100%', justifyContent: 'flex-start', textAlign: 'start', gap: 2, px: 3, py: 2, '&:hover': { bgcolor: theme => theme.tokens.fillTertiary }, '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: -2 } }}>
                    <Box aria-hidden sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary }}><Icon /></Box>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="subtitle1">{title}</Typography>
                      <Typography variant="body2" color="text.secondary">{text}</Typography>
                    </Box>
                    <ChevronForwardIcon aria-hidden sx={{ color: 'text.secondary', '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />
                  </ButtonBase>
                </Box>
              ))}
            </Box>
          : <Alert severity="info" sx={{ m: 3, mt: 1 }}>{t('copy_wallet_type')}</Alert>}
      </Paper>

      {devices.length > 0 && <>
        <Typography variant="h3" component="h2" sx={{ textWrap: 'balance', mt: 5, mb: 1.5 }}>{t('copy_devices_list')}</Typography>
        <Paper component="ul" sx={{ borderRadius: 4, listStyle: 'none', m: 0, p: 0 }}>
          {devices.map((device, i) => (
            <Box component="li" key={`${device.direction}:${device.name}`} sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 3, py: 2, borderTop: i ? theme => `1px solid ${theme.tokens.hairline}` : 'none' }}>
              <Box aria-hidden sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary }}><PhonePortraitOutlineIcon /></Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle1" noWrap>{device.name}</Typography>
                <Typography variant="body2" color="text.secondary">{t(device.direction === 'from' ? 'copy_device_from' : 'copy_device_to', { when: relativeTime(device.lastCopiedAt, Date.now(), i18n.language) })}</Typography>
              </Box>
              {phraseWallet && <Button variant="outlined" onClick={() => setOpen(device.direction)}>{t('copy_again')}</Button>}
            </Box>
          ))}
        </Paper>
      </>}
      <Typography variant="body2" color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '64ch', mt: 2 }}>{t('copy_list_hint')}</Typography>

      <CopyToPhoneSheet open={open === 'to'} onClose={() => setOpen(null)} identityKey={walletKey} chain={chain as any} removed={removed}
        profiles={profiles}
        onCopied={device => { rememberDevice(walletKey, { ...device, direction: 'to' }); setDevices(readDevices(walletKey)) }}
        onOpenBackup={() => history.push('/dashboard/settings/backup')} />
      <BottomSheet open={open === 'from'} onClose={() => setOpen(null)} title={t('copy_from_phone')} width="md">
        {open === 'from' && <CopyFromPhone expect={{ identityKey: walletKey, chain: String(chain) }} onReceived={mergeFromPhone} onClose={() => setOpen(null)} showIntro={false} />}
      </BottomSheet>
    </Box>
  )
}

/** `name` is the saved name ('' for the default label) and is what a copy sends; `label` is what the screen shows. */
interface ProfileChoice { index: number, name: string, label: string, identityKey: string, active: boolean }

/**
 * The profiles a copy can offer: those on the wallet's network now. A profile on another network
 * keeps its records under that network, so it is copied while the wallet is on that network.
 */
function profilesOf (manager: any, openName: string, openKey: string, chain: string): ProfileChoice[] {
  try {
    const records = manager?.profileRecords?.() as Array<ProfileChoice & { network?: string }> | undefined
    if (records?.length) return records.filter(r => !r.network || r.network === chain).sort((a, b) => Number(b.active) - Number(a.active))
  } catch { /* fall back to the open profile */ }
  return openKey ? [{ index: 0, name: openName, label: openName, identityKey: openKey, active: true }] : []
}

function artFor (state: CopyToPhoneState | null): CopyArtMode {
  switch (state?.phase) {
    case 'showing': case 'starting': case 'approve': return 'searching'
    case 'confirming': case 'copying': return 'copying'
    case 'done': return 'done'
    case 'error': return 'offline'
    default: return 'intro'
  }
}

function CopyToPhoneSheet ({ open, onClose, identityKey, chain, profiles, removed, onCopied }: {
  open: boolean, onClose: () => void, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn'
  profiles: ProfileChoice[], removed: number[], onCopied: (device: CopiedDevice) => void, onOpenBackup: () => void
}) {
  const { t } = useTranslation()
  const reauth = useReauth()
  const [step, setStep] = useState<'profiles' | 'running'>('profiles')
  const [chosen, setChosen] = useState<number[]>([])
  const [state, setState] = useState<CopyToPhoneState | null>(null)
  const [now, setNow] = useState(Date.now())
  const control = useRef<CopyToPhoneControl | null>(null)
  const [file, setFile] = useState<FileState | null>(null)
  const [help, setHelp] = useState(false)
  /** when the first code went up in this session (rotations don't reset it) */
  const [showingSince, setShowingSince] = useState<number | null>(null)
  const api = window.electronAPI?.walletCopy

  useEffect(() => {
    if (!open) return
    setChosen(profiles.map(p => p.index))
    setState(null)
    setFile(null)
    setShowingSince(null)
    setStep(profiles.length > 1 ? 'profiles' : 'running')
    if (profiles.length <= 1) void begin(profiles.map(p => p.index))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => { if (state?.phase !== 'showing' && file?.phase !== 'code') return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [state?.phase, file?.phase])
  useEffect(() => { if (state?.phase === 'showing') setShowingSince(since => since ?? Date.now()) }, [state?.phase])
  // the file's code carries the phrase: it hides itself after a minute
  useEffect(() => {
    if (file?.phase !== 'code') return
    const left = file.expiresAt - Date.now()
    const hide = () => { void copyScreenProtection(false); setFile(f => f?.phase === 'code' ? { phase: 'hidden', made: f.made, fileName: f.fileName, deleted: f.deleted } : f) }
    if (left <= 0) { hide(); return }
    const id = setTimeout(hide, left)
    return () => clearTimeout(id)
  }, [file]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state?.phase === 'done') onCopied({ name: state.peer.name, platform: state.peer.platform, lastCopiedAt: Date.now(), direction: 'to' }) }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  // leaving the screen ends the session: the listener never outlives it
  useEffect(() => () => { void control.current?.cancel(); void copyScreenProtection(false) }, [])

  async function begin (indices: number[]) {
    // Only once the password check passed: a cancel leaves the person on the step they were on.
    await reauth.run(t('copy_confirm_title'), async () => {
      setStep('running')
      const picked = profiles.filter(p => indices.includes(p.index))
      control.current = await startCopyToPhone({
        identityKey, chain,
        profiles: picked.map(p => ({ index: p.index, name: p.name, identityKey: p.identityKey, color: readProfileColor(p.identityKey) })),
        includes: ['records', 'settings', 'notes', 'contacts', 'apps'],
        getMnemonic: () => secrets.getMnemonic(),
        removed,
        localBundle: () => bundleFor(picked),
        onState: setState,
      })
    })
  }

  const bundleFor = (picked: ProfileChoice[]) => ({ format: 'bsv-copy-local', v: 1, profiles: Object.fromEntries(picked.map(p => [p.index, collectLocalData(p.identityKey, chain)])) })

  /** Can't connect: stop listening, seal the chosen profiles into a file, save it, then show its code. */
  async function copyWithFile () {
    await control.current?.cancel()
    control.current = null
    setFile({ phase: 'making', records: 0 })
    try {
      const picked = profiles.filter(p => chosen.includes(p.index))
      const made = await makeCopyFile({
        identityKey, chain,
        profiles: picked.map(p => ({ index: p.index, name: p.name, identityKey: p.identityKey, color: readProfileColor(p.identityKey) })),
        includes: ['records', 'settings', 'notes', 'contacts', 'apps'],
        localBundle: () => bundleFor(picked),
        onProgress: (records, total) => setFile({ phase: 'making', records, total }),
      })
      await saveFile(made)
    } catch (error) {
      console.warn('[walletCopy] file failed:', (error as Error)?.message)
      setFile({ phase: 'error' })
    }
  }

  async function saveFile (made: MadeCopyFile) {
    const saved = await api?.saveFile(COPY_FILE_NAME, made.bytes)
    if (!saved?.ok) { setFile(saved && (saved as { error?: string }).error === 'canceled' ? { phase: 'unsaved', made } : { phase: 'error' }); return }
    await showFileCode(made, saved.fileName)
  }

  async function showFileCode (made: MadeCopyFile, fileName: string, deleted?: boolean) {
    const phrase = secrets.getMnemonic()?.trim()
    if (!phrase || !api) { setFile({ phase: 'error' }); return }
    const isProtected = await copyScreenProtection(true, () => api.protect(true))
    const { qr, expiresAt } = fileCode(made, phrase, await api.deviceName())
    setFile({ phase: 'code', made, fileName, qr, expiresAt, protected: isProtected, deleted })
  }

  async function deleteFile () {
    const ok = await api?.deleteFile()
    if (ok) setFile(f => f && (f.phase === 'code' || f.phase === 'hidden') ? { ...f, deleted: true } : f)
  }

  const close = () => { void control.current?.cancel(); control.current = null; if (file) void copyScreenProtection(false); setFile(null); onClose() }
  const seconds = state?.phase === 'showing' ? Math.max(0, Math.round((state.expiresAt - now) / 1000)) : 0
  const selectedProfiles = useMemo(() => profiles.filter(p => chosen.includes(p.index)), [profiles, chosen])

  let body: React.ReactNode = null
  let actions: React.ReactNode = null
  const offerFile = <Button variant="text" onClick={() => void copyWithFile()}>{t('copy_file_offer')}</Button>
  if (file) {
    ;({ body, actions } = fileView(file))
  } else if (step === 'profiles') {
    body = <Stack gap={1}>
      <Typography color="text.secondary" sx={{ mb: 1 }}>{t('copy_profiles_body')}</Typography>
      {profiles.map(p => (
        <FormControlLabel key={p.index} sx={{ m: 0, px: 1.5, py: 1, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary, gap: 1 }}
          control={<Checkbox checked={chosen.includes(p.index)} onChange={(_, on) => setChosen(c => on ? [...c, p.index] : c.filter(i => i !== p.index))} />}
          label={<Stack direction="row" alignItems="center" gap={1.25}><WalletAvatar name={p.label} identityKey={p.identityKey} size={28} /><Box><Typography variant="subtitle2">{p.label}</Typography><Typography variant="caption" color="text.secondary" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(p.identityKey)}</Typography></Box></Stack>} />
      ))}
    </Stack>
    actions = <Button variant="contained" fullWidth size="large" disabled={!selectedProfiles.length} onClick={() => void begin(chosen)}>{t('copy_continue')}</Button>
  } else if (!state || state.phase === 'starting') {
    body = <Stack alignItems="center" gap={2} sx={{ py: 3 }}><CopyArt mode="searching" scale={0.8} /><LinearProgress sx={{ width: 160 }} /></Stack>
  } else if (state.phase === 'showing') {
    body = <Stack direction={{ xs: 'column', sm: 'row' }} gap={4} alignItems="center">
      <Box sx={{ p: 2, bgcolor: '#fff', borderRadius: 3, lineHeight: 0, flexShrink: 0 }} role="img" aria-label={t('copy_qr_label')}>
        <QRCodeSVG value={state.qr} size={208} level="M" />
      </Box>
      <Stack component="ol" gap={1.5} sx={{ m: 0, pl: 2.5 }}>
        <Typography component="li">{t('copy_step_install')}</Typography>
        <Typography component="li">{t('copy_step_open')}</Typography>
        <Typography component="li">{t('copy_step_scan')}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ listStyle: 'none', ml: -2.5 }} aria-live="polite">{t('copy_qr_renews', { seconds })}</Typography>
        <Box sx={{ listStyle: 'none', ml: -2.5, textAlign: 'center', mt: 1 }}><Button variant="outlined" onClick={() => setHelp(true)}>{t('copy_troubleshoot')}</Button></Box>
      </Stack>
    </Stack>
    body = <Stack gap={2.5}>{body}<OsPromptHint /></Stack>
    const late = showingSince != null && now - showingSince >= OFFER_FILE_AFTER_MS
    actions = <Stack gap={1.5} sx={{ width: '100%' }} alignItems="center">
      {!state.protected && <Alert severity="warning" sx={{ width: '100%' }}>{t('copy_no_screen_protection')}</Alert>}
      {late && <Box aria-live="polite">{offerFile}</Box>}
    </Stack>
  } else if (state.phase === 'approve') {
    body = <Stack alignItems="center" gap={2} sx={{ textAlign: 'center', py: 1 }}>
      <Typography sx={{ textWrap: 'balance' }}>{t('copy_approve_body', { device: keepTogether(state.peer.name) })}</Typography>
      <Typography component="p" aria-label={state.code.split('').join(' ')} sx={{ fontSize: 56, fontWeight: 700, letterSpacing: '0.18em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{state.code}</Typography>
      <Typography variant="body2" color="text.secondary">{t('copy_approve_hint')}</Typography>
    </Stack>
    actions = <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
      <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => control.current?.answer(false)}>{t('copy_not_my_phone')}</Button>
      <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => control.current?.answer(true)}>{t('copy_send')}</Button>
    </Stack>
  } else if (state.phase === 'confirming' || state.phase === 'copying') {
    body = <Stack alignItems="center" gap={2} sx={{ textAlign: 'center', py: 1 }}>
      <CopyArt mode="copying" />
      <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{state.phase === 'confirming' ? t('copy_waiting_phone', { device: keepTogether(state.peer.name) }) : t('copy_copying', { device: keepTogether(state.peer.name) })}</Typography>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 0.75, borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary }}>
        <WalletAvatar name="" identityKey={identityKey} size={20} />
        <Typography variant="body2" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(identityKey)}</Typography>
      </Stack>
      {state.phase === 'confirming'
        ? <Typography variant="body2" color="text.secondary">{t('copy_fingerprint_hint')}</Typography>
        : <CopyProgress key={state.profile ?? -1} records={state.records} total={state.total} />}
    </Stack>
    actions = <Button fullWidth onClick={close}>{t('copy_cancel')}</Button>
  } else if (state.phase === 'done') {
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center', py: 1 }}>
      <CopyArt mode="done" />
      <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t('copy_done_title', { device: keepTogether(state.peer.name) })}</Typography>
      <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '46ch' }}>{t('copy_done_body')}</Typography>
    </Stack>
    actions = <Button variant="contained" fullWidth size="large" onClick={close}>{t('copy_done')}</Button>
  } else if (state.phase === 'error') {
    const key = `copy_error_${state.code.replace(/-/g, '_')}`
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center', py: 1 }}>
      <CopyArt mode="offline" />
      <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t(state.code === 'declined' || state.code === 'rejected' ? 'copy_stopped_title' : 'copy_error_title')}</Typography>
      <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '50ch' }}>{t([key, 'copy_error_internal'])}</Typography>
    </Stack>
    const connection = state.code === 'no-network' || state.code === 'internal' || state.code === 'protocol' || state.code === 'version'
    actions = <Stack gap={1} sx={{ width: '100%' }} alignItems="center">
      <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
        <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={close}>{t('copy_close')}</Button>
        <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => { setState(null); void begin(chosen) }}>{t('copy_try_again')}</Button>
      </Stack>
      <Stack direction="row" gap={1} flexWrap="wrap" justifyContent="center">
        {connection && <Button variant="text" onClick={() => setHelp(true)}>{t('copy_help_cta')}</Button>}
        {connection && offerFile}
      </Stack>
    </Stack>
  }

  function fileView (f: FileState): { body: React.ReactNode, actions: React.ReactNode } {
    if (f.phase === 'making') return {
      body: <Stack alignItems="center" gap={2} sx={{ textAlign: 'center', py: 1 }}>
        <CopyArt mode="copying" />
        <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t('copy_file_making')}</Typography>
        <CopyProgress records={f.records} total={f.total} />
      </Stack>,
      actions: null,
    }
    if (f.phase === 'error' || f.phase === 'unsaved') return {
      body: <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center', py: 1 }}>
        <CopyArt mode="offline" />
        <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t(f.phase === 'unsaved' ? 'copy_file_unsaved_title' : 'copy_error_title')}</Typography>
        <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '50ch' }}>{t(f.phase === 'unsaved' ? 'copy_file_unsaved' : 'copy_file_error')}</Typography>
      </Stack>,
      actions: <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
        <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={close}>{t('copy_close')}</Button>
        <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => void (f.phase === 'unsaved' ? saveFile(f.made) : copyWithFile())}>{t(f.phase === 'unsaved' ? 'copy_file_save' : 'copy_try_again')}</Button>
      </Stack>,
    }
    const seconds = f.phase === 'code' ? Math.max(0, Math.round((f.expiresAt - now) / 1000)) : 0
    const steps = <Stack component="ol" gap={1.5} sx={{ m: 0, pl: 2.5 }}>
      <Box component="li">
        <Typography>{t('copy_file_step_move', { file: f.fileName })}</Typography>
        {!f.deleted && <Button size="small" variant="text" sx={{ p: 0, minWidth: 0, mt: 0.5, fontWeight: 600 }} onClick={() => void api?.revealFile()}>{t('copy_file_reveal')}</Button>}
      </Box>
      <Typography component="li">{t('copy_step_open')}</Typography>
      <Typography component="li">{t('copy_file_step_scan')}</Typography>
    </Stack>
    const deleteRow = f.deleted
      ? <Typography variant="body2" color="text.secondary" aria-live="polite">{t('copy_file_deleted')}</Typography>
      : <Typography variant="body2" color="text.secondary">{t('copy_file_delete_hint')}</Typography>
    if (f.phase === 'code') return {
      body: <Stack gap={2.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={4} alignItems="center">
          <Box sx={{ p: 2, bgcolor: '#fff', borderRadius: 3, lineHeight: 0, flexShrink: 0 }} role="img" aria-label={t('copy_qr_label')}>
            <QRCodeSVG value={f.qr} size={208} level="M" />
          </Box>
          <Stack gap={1.5}>
            {steps}
            <Typography variant="caption" color="text.secondary" aria-live="polite">{t('copy_file_hides', { seconds })}</Typography>
          </Stack>
        </Stack>
        <Alert severity="warning">{t('copy_file_warning')}</Alert>
        {!f.protected && <Alert severity="warning">{t('copy_no_screen_protection')}</Alert>}
        {deleteRow}
      </Stack>,
      actions: <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
        <Button variant="outlined" size="large" sx={{ flex: 1 }} disabled={f.deleted} onClick={() => void deleteFile()}>{t('copy_file_delete')}</Button>
        <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={close}>{t('copy_done')}</Button>
      </Stack>,
    }
    return {
      body: <Stack gap={2.5}>
        <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center' }}>
          <CopyArt mode="intro" scale={0.8} />
          <Typography variant="h3" component="p" sx={{ textWrap: 'balance' }}>{t('copy_file_hidden_title')}</Typography>
          <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '50ch' }}>{t('copy_file_hidden')}</Typography>
        </Stack>
        {steps}
        {deleteRow}
      </Stack>,
      // with the file gone the code opens nothing: only Done is left
      actions: f.deleted
        ? <Button variant="contained" fullWidth size="large" onClick={close}>{t('copy_done')}</Button>
        : <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
            <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => void deleteFile()}>{t('copy_file_delete')}</Button>
            <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => void reauth.run(t('copy_confirm_title'), async () => { await showFileCode(f.made, f.fileName) })}>{t('copy_file_show_again')}</Button>
          </Stack>,
    }
  }

  return <>
    <BottomSheet open={open} onClose={close} title={file ? t('copy_file_title') : t('copy_to_phone')} width="md" actions={actions}
      hero={step === 'profiles' ? <Box sx={{ display: 'flex', justifyContent: 'center' }}><CopyArt mode="intro" scale={0.8} /></Box> : undefined}>
      {body}
    </BottomSheet>
    {reauth.sheet}
    <CopyHelpSheet open={help} onClose={() => setHelp(false)} onTryAgain={state?.phase === 'error' ? () => { setState(null); void begin(chosen) } : undefined} />
  </>
}
