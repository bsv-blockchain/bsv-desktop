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
import { Alert, Box, Button, Checkbox, FormControlLabel, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../../WalletContext'
import BottomSheet from '../../../components/BottomSheet'
import { useReauth } from '../../../components/ReauthSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { CopyArt, type CopyArtMode } from '../../../components/art/CopyArt'
import { ArrowBackIcon, PhonePortraitOutlineIcon } from '../../../components/icons'
import WalletAvatar from '../../../components/WalletAvatar'
import * as secrets from '../../../services/secrets'
import { collectLocalData } from '../../../services/localData'
import { readProfileColor } from '../../../services/walletColors'
import { relativeTime } from '../Apps/appsModel'
import { startCopyToPhone, type CopyToPhoneControl, type CopyToPhoneState } from '../../../services/walletCopy/desktopSender'

interface CopiedDevice { name: string, platform: string, lastCopiedAt: number }
const devicesKey = (identityKey: string) => `walletCopy.devices.v1:${identityKey}`

export function readDevices (identityKey: string): CopiedDevice[] {
  try {
    const list = JSON.parse(localStorage.getItem(devicesKey(identityKey)) || '[]')
    return Array.isArray(list) ? list.filter(d => typeof d?.name === 'string' && Number.isFinite(d?.lastCopiedAt)) : []
  } catch { return [] }
}

function rememberDevice (identityKey: string, device: CopiedDevice) {
  const others = readDevices(identityKey).filter(d => d.name !== device.name)
  try { localStorage.setItem(devicesKey(identityKey), JSON.stringify([device, ...others].slice(0, 20))) } catch { /* full: the list is only a convenience */ }
}

const short = (key: string) => key ? `${key.slice(0, 6)}…${key.slice(-6)}` : ''
const backSx = { color: 'text.secondary', marginInlineStart: -1, mb: 2, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } } as const

export default function YourDevices () {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const { loginType, activeProfile, managers, chain } = useContext(WalletContext)
  const identityKey = activeProfile?.identityKey || ''
  const [devices, setDevices] = useState<CopiedDevice[]>(() => readDevices(identityKey))
  const [open, setOpen] = useState(false)
  useEffect(() => setDevices(readDevices(identityKey)), [identityKey, open])
  const phraseWallet = loginType === 'mnemonic' && !!secrets.getMnemonic()?.trim()

  return (
    <Box sx={{ maxWidth: 880 }}>
      <Button component={RouterLink} to="/dashboard/wallet-settings" size="small" startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={backSx}>{t('wallet_settings_back')}</Button>
      <Typography variant="h1" sx={{ mb: 1 }}>{t('copy_devices_title')}</Typography>
      <Typography color="text.secondary" sx={{ mb: 4, maxWidth: '60ch' }}>{t('copy_devices_subtitle')}</Typography>

      {devices.length === 0
        ? <Paper sx={{ borderRadius: 4 }}>
            <EmptyState art={<CopyArt mode="intro" />} headingComponent="h2" title={t('copy_empty_title')} body={t('copy_empty_body')}
              action={phraseWallet ? { label: t('copy_to_phone'), onClick: () => setOpen(true) } : undefined} />
            {!phraseWallet && <Alert severity="info" sx={{ m: 3, mt: 0 }}>{t('copy_wallet_type')}</Alert>}
          </Paper>
        : <Stack gap={2}>
            <Paper component="ul" sx={{ borderRadius: 4, listStyle: 'none', m: 0, p: 0 }}>
              {devices.map((device, i) => (
                <Box component="li" key={device.name} sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 3, py: 2, borderTop: i ? theme => `1px solid ${theme.tokens.hairline}` : 'none' }}>
                  <Box aria-hidden sx={{ width: 40, height: 40, borderRadius: 2.5, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillTertiary }}><PhonePortraitOutlineIcon /></Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle1" noWrap>{device.name}</Typography>
                    <Typography variant="body2" color="text.secondary">{t('copy_last_copied', { when: relativeTime(device.lastCopiedAt, Date.now(), i18n.language) })}</Typography>
                  </Box>
                  {phraseWallet && <Button variant="outlined" onClick={() => setOpen(true)}>{t('copy_again')}</Button>}
                </Box>
              ))}
            </Paper>
            {phraseWallet && <Box><Button variant="contained" startIcon={<PhonePortraitOutlineIcon />} onClick={() => setOpen(true)}>{t('copy_to_phone')}</Button></Box>}
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '64ch' }}>{t('copy_list_hint')}</Typography>
          </Stack>}

      <CopyToPhoneSheet open={open} onClose={() => setOpen(false)} identityKey={identityKey} chain={chain as any}
        profiles={profilesOf(managers.walletManager, activeProfile?.name || '', identityKey)}
        onCopied={device => { rememberDevice(identityKey, device); setDevices(readDevices(identityKey)) }}
        onOpenBackup={() => history.push('/dashboard/settings/backup')} />
    </Box>
  )
}

interface ProfileChoice { index: number, name: string, identityKey: string, active: boolean }

function profilesOf (manager: any, openName: string, openKey: string): ProfileChoice[] {
  try {
    const records = manager?.profileRecords?.() as ProfileChoice[] | undefined
    if (records?.length) return [...records].sort((a, b) => Number(b.active) - Number(a.active))
  } catch { /* fall back to the open profile */ }
  return openKey ? [{ index: 0, name: openName, identityKey: openKey, active: true }] : []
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

function CopyToPhoneSheet ({ open, onClose, identityKey, chain, profiles, onCopied }: {
  open: boolean, onClose: () => void, identityKey: string, chain: 'main' | 'test' | 'ttn' | 'tstn'
  profiles: ProfileChoice[], onCopied: (device: CopiedDevice) => void, onOpenBackup: () => void
}) {
  const { t } = useTranslation()
  const reauth = useReauth()
  const [step, setStep] = useState<'profiles' | 'running'>('profiles')
  const [chosen, setChosen] = useState<number[]>([])
  const [state, setState] = useState<CopyToPhoneState | null>(null)
  const [now, setNow] = useState(Date.now())
  const control = useRef<CopyToPhoneControl | null>(null)

  useEffect(() => {
    if (!open) return
    setChosen(profiles.map(p => p.index))
    setState(null)
    setStep(profiles.length > 1 ? 'profiles' : 'running')
    if (profiles.length <= 1) void begin(profiles.map(p => p.index))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => { if (state?.phase !== 'showing') return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [state?.phase])
  useEffect(() => { if (state?.phase === 'done') onCopied({ name: state.peer.name, platform: state.peer.platform, lastCopiedAt: Date.now() }) }, [state]) // eslint-disable-line react-hooks/exhaustive-deps
  // leaving the screen ends the session: the listener never outlives it
  useEffect(() => () => { void control.current?.cancel() }, [])

  async function begin (indices: number[]) {
    setStep('running')
    await reauth.run(t('copy_confirm_title'), async () => {
      const picked = profiles.filter(p => indices.includes(p.index))
      control.current = await startCopyToPhone({
        identityKey, chain,
        profiles: picked.map(p => ({ index: p.index, name: p.name, identityKey: p.identityKey, color: readProfileColor(p.identityKey) })),
        includes: ['records', 'settings', 'notes', 'contacts', 'apps'],
        getMnemonic: () => secrets.getMnemonic(),
        localBundle: () => ({ format: 'bsv-copy-local', v: 1, profiles: Object.fromEntries(picked.map(p => [p.index, collectLocalData(p.identityKey, chain)])) }),
        onState: setState,
      })
    })
  }

  const close = () => { void control.current?.cancel(); control.current = null; onClose() }
  const seconds = state?.phase === 'showing' ? Math.max(0, Math.round((state.expiresAt - now) / 1000)) : 0
  const selectedProfiles = useMemo(() => profiles.filter(p => chosen.includes(p.index)), [profiles, chosen])

  let body: React.ReactNode = null
  let actions: React.ReactNode = null
  if (step === 'profiles') {
    body = <Stack gap={1}>
      <Typography color="text.secondary" sx={{ mb: 1 }}>{t('copy_profiles_body')}</Typography>
      {profiles.map(p => (
        <FormControlLabel key={p.index} sx={{ m: 0, px: 1.5, py: 1, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary, gap: 1 }}
          control={<Checkbox checked={chosen.includes(p.index)} onChange={(_, on) => setChosen(c => on ? [...c, p.index] : c.filter(i => i !== p.index))} />}
          label={<Stack direction="row" alignItems="center" gap={1.25}><WalletAvatar name={p.name} identityKey={p.identityKey} size={28} /><Box><Typography variant="subtitle2">{p.name}</Typography><Typography variant="caption" color="text.secondary" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(p.identityKey)}</Typography></Box></Stack>} />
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
      </Stack>
    </Stack>
    actions = !state.protected ? <Alert severity="warning" sx={{ width: '100%' }}>{t('copy_no_screen_protection')}</Alert> : null
  } else if (state.phase === 'approve') {
    body = <Stack alignItems="center" gap={2} sx={{ textAlign: 'center', py: 1 }}>
      <Typography>{t('copy_approve_body', { device: state.peer.name })}</Typography>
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
      <Typography variant="h3" component="p">{state.phase === 'confirming' ? t('copy_waiting_phone', { device: state.peer.name }) : t('copy_copying', { device: state.peer.name })}</Typography>
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 0.75, borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary }}>
        <WalletAvatar name="" identityKey={identityKey} size={20} />
        <Typography variant="body2" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(identityKey)}</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary">{state.phase === 'confirming' ? t('copy_fingerprint_hint') : t('copy_progress', { chunks: state.chunks })}</Typography>
      {state.phase === 'copying' && <LinearProgress sx={{ width: 220 }} />}
    </Stack>
    actions = <Button fullWidth onClick={close}>{t('copy_cancel')}</Button>
  } else if (state.phase === 'done') {
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center', py: 1 }}>
      <CopyArt mode="done" />
      <Typography variant="h3" component="p">{t('copy_done_title', { device: state.peer.name })}</Typography>
      <Typography color="text.secondary" sx={{ maxWidth: '46ch' }}>{t('copy_done_body')}</Typography>
    </Stack>
    actions = <Button variant="contained" fullWidth size="large" onClick={close}>{t('copy_done')}</Button>
  } else if (state.phase === 'error') {
    const key = `copy_error_${state.code.replace(/-/g, '_')}`
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center', py: 1 }}>
      <CopyArt mode="offline" />
      <Typography variant="h3" component="p">{t(state.code === 'declined' || state.code === 'rejected' ? 'copy_stopped_title' : 'copy_error_title')}</Typography>
      <Typography color="text.secondary" sx={{ maxWidth: '50ch' }}>{t([key, 'copy_error_internal'])}</Typography>
    </Stack>
    actions = <Stack direction="row" gap={1.5} sx={{ width: '100%' }}>
      <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={close}>{t('copy_close')}</Button>
      <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => { setState(null); void begin(chosen) }}>{t('copy_try_again')}</Button>
    </Stack>
  }

  return <>
    <BottomSheet open={open} onClose={close} title={t('copy_to_phone')} width="md" actions={actions}
      hero={step === 'profiles' ? <Box sx={{ display: 'flex', justifyContent: 'center' }}><CopyArt mode="intro" scale={0.8} /></Box> : undefined}>
      {body}
    </BottomSheet>
    {reauth.sheet}
  </>
}
