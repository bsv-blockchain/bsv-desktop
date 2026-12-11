/**
 * Copy from phone (docs/copy-to-phone.md §3.2): this computer shows a code, the phone scans it
 * (Settings → Your devices → Copy to computer), the person checks the matching code and taps
 * Send on the phone, says "yes, that's my wallet" here, and the phone sends the phrase, its
 * profiles' records and its settings.
 *
 * Two places use it:
 * - the welcome screen ("I use BSV Browser on my phone"): `onReceived` opens the new wallet, as
 *   importing a phrase does, and the page moves on;
 * - Your devices → Copy from phone, for the wallet open here (`expect`): only that wallet, on its
 *   network, is taken; `onReceived` merges profiles and settings, then this shows the outcome.
 */
import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Stack, Typography } from '@mui/material'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { CopyArt, type CopyArtMode } from '../../components/art/CopyArt'
import WalletAvatar from '../../components/WalletAvatar'
import CopyHelpSheet from '../../components/walletCopy/CopyHelpSheet'
import OsPromptHint from '../../components/walletCopy/OsPromptHint'
import CopyProgress from '../../components/walletCopy/CopyProgress'
import { startCopyFromPhone, type CopyFromPhoneControl, type CopyFromPhoneState, type ReceivedWallet } from '../../services/walletCopy/desktopReceiver'
import { keepTogether } from '../../services/walletCopy/devices'

const short = (key: string) => key ? `${key.slice(0, 6)}…${key.slice(-6)}` : ''
/** errors where the two devices didn't reach each other (the tips can help) */
const CONNECTION_ERRORS = ['no-network', 'internal', 'protocol', 'storage']
const networkName = (chain: string | undefined, t: (k: string) => string) => chain === 'main' ? t('cfp_network_main') : t('cfp_network_test')

export interface CopyFromPhoneProps {
  onReceived(wallet: ReceivedWallet): Promise<void>
  /** the wallet open here, for Copy again (Your devices) */
  expect?: { identityKey: string, chain: string }
  /** Your devices: after the outcome, or to give up */
  onClose?(): void
  /** the title block above the code (the welcome screen has its own page; the sheet has a title) */
  showIntro?: boolean
}

export default function CopyFromPhone ({ onReceived, expect, onClose, showIntro = true }: CopyFromPhoneProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<CopyFromPhoneState | null>(null)
  const [now, setNow] = useState(Date.now())
  const [opening, setOpening] = useState(false)
  const [opened, setOpened] = useState<ReceivedWallet | null>(null)
  const [openError, setOpenError] = useState('')
  const [help, setHelp] = useState(false)
  const control = useRef<CopyFromPhoneControl | null>(null)
  const [run, setRun] = useState(0)

  useEffect(() => {
    let alive = true
    setState(null); setOpening(false); setOpened(null); setOpenError('')
    void startCopyFromPhone({ expect, onState: s => { if (alive) setState(s) } }).then(c => { if (alive) control.current = c; else void c.cancel() })
    return () => { alive = false; void control.current?.cancel(); control.current = null }
  }, [run]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state?.phase !== 'showing') return; const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [state?.phase])
  // Received: hand it over (open it, or merge it), once
  useEffect(() => {
    if (state?.phase !== 'received' || opening || opened) return
    setOpening(true)
    onReceived(state.wallet)
      .then(() => setOpened(state.wallet))
      .catch((e: Error) => setOpenError(e?.message || t('cfp_error_open')))
      .finally(() => setOpening(false))
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  const again = () => setRun(r => r + 1)
  const seconds = state?.phase === 'showing' ? Math.max(0, Math.round((state.expiresAt - now) / 1000)) : 0
  const art: CopyArtMode = openError || state?.phase === 'error' ? 'offline' : opened ? 'done' : state?.phase === 'copying' || state?.phase === 'messages' || opening ? 'copying' : state?.phase === 'code' || state?.phase === 'confirm' ? 'intro' : 'searching'

  let body: React.ReactNode
  if (openError) {
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" sx={{ textWrap: 'balance' }}>{t('copy_error_title')}</Typography>
      <Alert severity="error" sx={{ alignSelf: 'stretch', textAlign: 'start' }}>{openError}</Alert>
      <Button variant="contained" size="large" onClick={again}>{t('copy_try_again')}</Button>
    </Stack>
  } else if (opened) {
    // Your devices: the outcome (the welcome screen has moved on by now)
    body = <Stack alignItems="center" gap={1.5} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" role="status" sx={{ textWrap: 'balance' }}>{t('cfp_done_title', { device: keepTogether(opened.peer.name) })}</Typography>
      <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '46ch' }}>{t(opened.result.profiles.some(p => p.inserts + p.updates > 0) ? 'cfp_done_body' : 'cfp_done_same')}</Typography>
      {onClose && <Button variant="contained" size="large" sx={{ mt: 1, minWidth: 200 }} onClick={onClose}>{t('copy_done')}</Button>}
    </Stack>
  } else if (opening || state?.phase === 'received') {
    body = <Stack alignItems="center" gap={2} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" role="status" sx={{ textWrap: 'balance' }}>{expect ? t('cfp_merging') : t('cfp_opening')}</Typography>
      <LinearProgress sx={{ width: 220 }} aria-hidden />
    </Stack>
  } else if (!state || state.phase === 'starting') {
    body = <Stack alignItems="center" sx={{ py: 3 }}><LinearProgress sx={{ width: 160 }} aria-label={t('a11y_working')} /></Stack>
  } else if (state.phase === 'showing') {
    body = <Stack gap={2.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={4} alignItems="center">
        <Box sx={{ p: 2, bgcolor: '#fff', borderRadius: 3, lineHeight: 0, flexShrink: 0 }} role="img" aria-label={t('copy_qr_label')}>
          <QRCodeSVG value={state.qr} size={200} level="M" />
        </Box>
        <Stack component="ol" gap={1.5} sx={{ m: 0, pl: 2.5 }}>
          <Typography component="li">{t('cfp_step_open')}</Typography>
          <Typography component="li">{t('cfp_step_go')}</Typography>
          <Typography component="li">{t('cfp_step_scan')}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ listStyle: 'none', ml: -2.5 }} aria-live="polite">{t('copy_qr_renews', { seconds })}</Typography>
        </Stack>
      </Stack>
      <OsPromptHint />
      <Box>
        <Typography variant="body2" color="text.secondary">{t('cfp_same_wifi')}</Typography>
        <Box sx={{ textAlign: 'center', mt: 2 }}><Button variant="outlined" onClick={() => setHelp(true)}>{t('copy_troubleshoot')}</Button></Box>
      </Box>
    </Stack>
  } else if (state.phase === 'code') {
    body = <Stack alignItems="center" gap={1.25} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" sx={{ textWrap: 'balance' }}>{t('cfp_check_code', { device: keepTogether(state.peer.name) })}</Typography>
      <Typography component="p" aria-label={state.code.split('').join(' ')} sx={{ fontSize: 56, fontWeight: 700, letterSpacing: '0.18em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.1, my: 1 }}>{state.code}</Typography>
      <Typography color="text.secondary" role="status">{t('cfp_check_code_hint')}</Typography>
      <Stack direction="row" alignItems="center" gap={0.75} sx={{ mt: 1 }}>
        <Typography variant="body2" color="text.secondary">{t('cfp_code_differs')}</Typography>
        <Button size="small" variant="text" onClick={again} sx={{ p: 0, minWidth: 0, fontWeight: 600 }}>{t('cfp_start_over')}</Button>
      </Stack>
    </Stack>
  } else if (state.phase === 'confirm') {
    body = <Stack gap={2}>
      <Box>
        <Typography variant="h3" component="h2" sx={{ textWrap: 'balance', mb: 0.75 }}>{t('cfp_is_this_yours')}</Typography>
        <Typography color="text.secondary">{t(expect ? 'cfp_is_this_yours_merge' : 'cfp_is_this_yours_body', { device: keepTogether(state.peer.name) })}</Typography>
      </Box>
      <Stack component="ul" gap={1} sx={{ listStyle: 'none', m: 0, p: 0 }} aria-label={t('cfp_profiles')}>
        {state.offer.profiles.map(p => (
          <Stack component="li" key={p.index} direction="row" alignItems="center" gap={1.25} sx={{ px: 1.5, py: 1, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary }}>
            <WalletAvatar name={p.name} identityKey={p.identityKey} size={28} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle2" noWrap>{p.name}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: theme => theme.fonts.mono }}>{short(p.identityKey)}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
      <Stack direction="row" gap={1.5}>
        <Button variant="outlined" size="large" sx={{ flex: 1 }} onClick={() => control.current?.answer(false)}>{t('cfp_no')}</Button>
        <Button variant="contained" size="large" sx={{ flex: 1 }} onClick={() => control.current?.answer(true)} autoFocus>{t('cfp_yes')}</Button>
      </Stack>
    </Stack>
  } else if (state.phase === 'copying') {
    body = <Stack alignItems="center" gap={1.25} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" aria-live="polite" sx={{ textWrap: 'balance' }}>{t('cfp_copying', { name: state.profile.name })}</Typography>
      {state.of > 1 && <Typography variant="body2" color="text.secondary">{t('cfp_copying_count', { at: state.at, of: state.of })}</Typography>}
      <CopyProgress key={state.profile.index} records={state.records} total={state.total} width={240} />
      <Typography variant="body2" color="text.secondary">{t('cfp_keep_open')}</Typography>
    </Stack>
  } else if (state.phase === 'messages') {
    const p = state.progress
    body = <Stack alignItems="center" gap={1.25} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" aria-live="polite" sx={{ textWrap: 'balance' }}>{t('copy_messages_title', { count: p.chats })}</Typography>
      <Typography variant="body2" color="text.secondary" aria-live="polite">{p.stage === 'joining' ? t('copy_messages_joining', { joined: p.joined, chats: p.chats }) : t('copy_messages_history', { got: p.got, parts: p.parts })}</Typography>
      <LinearProgress variant={p.stage === 'history' && p.parts ? 'determinate' : 'indeterminate'} value={p.parts ? Math.round(p.got / p.parts * 100) : undefined} sx={{ width: 240, borderRadius: 2 }} aria-label={t('copy_messages_title', { count: p.chats })} />
      <Typography variant="body2" color="text.secondary">{t('cfp_keep_open')}</Typography>
    </Stack>
  } else {
    const code = state.phase === 'error' ? state.code : 'internal'
    const detail = state.phase === 'error' ? state.detail : undefined
    const message = code === 'mismatch' ? t('cfp_error_mismatch')
      : code === 'declined' ? t('cfp_error_declined')
      : code === 'rejected' ? t('cfp_error_rejected')
      : code === 'storage' ? t('cfp_error_storage')
      : code === 'other-wallet' ? t('cfp_error_other_wallet')
      : code === 'other-network' ? t('cfp_error_other_network', { phone: networkName(detail, t), here: networkName(expect?.chain, t) })
      : t([`copy_error_${String(code).replace(/-/g, '_')}`, 'copy_error_internal'])
    body = <Stack alignItems="center" gap={1.25} sx={{ textAlign: 'center' }}>
      <Typography variant="h3" component="h2" sx={{ textWrap: 'balance' }}>{t(code === 'declined' || code === 'rejected' ? 'copy_stopped_title' : 'copy_error_title')}</Typography>
      <Typography color="text.secondary" sx={{ textWrap: 'balance', maxWidth: '46ch' }} role="alert">{message}</Typography>
      <Stack direction="row" gap={1.5} sx={{ mt: 1.5 }} flexWrap="wrap" justifyContent="center">
        {onClose && <Button variant="outlined" size="large" onClick={onClose}>{t('copy_close')}</Button>}
        <Button variant="contained" size="large" onClick={again}>{t('copy_try_again')}</Button>
      </Stack>
      {CONNECTION_ERRORS.includes(code) && <Button variant="text" onClick={() => setHelp(true)}>{t('copy_help_cta')}</Button>}
    </Stack>
  }

  const intro = showIntro && (!state || state.phase === 'starting' || state.phase === 'showing') && !openError && !opened
  return <>
    <Stack gap={3}>
      <Box sx={{ display: 'flex', justifyContent: 'center' }}><CopyArt mode={art} reverse scale={0.8} /></Box>
      {intro && <Box>
        <Typography variant="h2" component="h1" sx={{ textWrap: 'balance', mb: 1 }}>{t(expect ? 'cfp_title_again' : 'cfp_title')}</Typography>
        <Typography color="text.secondary">{t(expect ? 'cfp_body_again' : 'cfp_body')}</Typography>
      </Box>}
      {body}
    </Stack>
    <CopyHelpSheet open={help} onClose={() => setHelp(false)} onTryAgain={state?.phase === 'error' ? again : undefined} />
  </>
}
