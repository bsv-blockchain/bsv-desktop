import { useContext, useEffect, useRef, useState } from 'react'
import { withMessages } from '../../services/messaging/backup'
import InfoPopover from '../../components/InfoPopover'
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Link as MuiLink, Paper, Stack, TextField, Typography, alpha } from '@mui/material'
import { ArrowBackIcon, DocumentTextOutlineIcon, DownloadOutlineIcon } from '../../components/icons'
import SigilFace from '../../components/sigil/SigilFace'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { WalletContext } from '../../WalletContext'
import { EmptyState } from '../../components/art/EmptyState'
import { FilesArt } from '../../components/art/FilesArt'
import { getWalletService } from '../../hooks/useWalletService'
import { walletDataCall } from '../../walletPortability/session'
import type { ArchiveJob } from '../../../../electron/wallet-portability/repository'
import { useSubmitShortcut } from '../../components/shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../Dashboard/SubmitHint'
import { openUrl } from '../../utils/openUrl'
import { useFocusTarget } from '../Dashboard/Settings/useFocusTarget'
import LocalDataSheet from '../../components/localData/LocalDataSheet'
import { useLocalDataWallet } from '../../components/localData/useLocalDataWallet'
import { collectLocalData, sealLocalData } from '../../services/localData'

/** A file in the list; `hasSettings` when a settings file came with it (electron/wallet-portability/settingsSidecar.ts). */
type FileRow = ArchiveJob & { hasSettings?: boolean }

/** A file's state in plain words. */
const STATE_LABELS: Record<string, string> = {
  preparing: 'Checking', ready: 'Checked', restored: 'Restored as a copy', merging: 'Merging…', merged: 'Merged',
  activating: 'Switching…', active: 'In use', interrupted: 'Interrupted',
}

export default function WalletData() {
  const { t } = useTranslation()
  const { chain: selectedNetwork } = useContext(WalletContext)
  const service = getWalletService(), session = service.walletData
  const [jobs, setJobs] = useState<FileRow[]>([]), [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [openPass, setOpenPass] = useState('')
  const [status, setStatus] = useState(''), [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<{ title: string; body: string; action: () => Promise<void> }>()
  // Settings and notes travel beside the wallet file, locked by the wallet itself.
  const localData = useLocalDataWallet()
  const [withSettings, setWithSettings] = useState(true)
  const [settingsSheet, setSettingsSheet] = useState<{ fileText: string | null } | null>(null)
  const active = useRef(false), mounted = useRef(true)
  const refresh = async () => { const rows = await walletDataCall('list'); if (mounted.current) setJobs(rows) }
  useEffect(() => {
    mounted.current = true
    void refresh().catch(() => setStatus('Couldn\'t read your saved recovery files. They are still on this device.'))
    const unsubscribe = window.electronAPI.walletData.onProgress(message => { if (mounted.current) setStatus(message) })
    return () => { mounted.current = false; unsubscribe(); if (active.current) { session?.cancel(); void walletDataCall('cancel') } }
  }, [session])
  const run = async (action: () => Promise<void>) => {
    if (active.current) return
    active.current = true; setBusy(true); setPassword(''); setConfirmation(''); setOpenPass(''); setStatus('Preparing…')
    try { await action() }
    catch (error) { if (mounted.current) setStatus(error instanceof Error ? error.message : 'Stopped. Your original files and recovery copies are still stored.') }
    finally { active.current = false; if (mounted.current) { setBusy(false); await refresh().catch(() => {}) } }
  }
  const match = (job: ArchiveJob) => job.summary?.chain === selectedNetwork && (!session || job.summary.identityKey === session.identityKey)
  const exportReady = password.length >= 12 && password === confirmation
  // Say why export stays unavailable instead of only disabling it (WCAG 3.3.1).
  const mismatch = !!confirmation && password !== confirmation
  // Open a file: pick it first; a locked file (BRC-39) then asks for its passphrase, a plain one opens straight away.
  // A file kept from a wrong passphrase ("Check file again") is asked for again the same way.
  const [picked, setPicked] = useState<{ token: string; fileName: string; encrypted: boolean; retryId?: string } | null>(null)
  const verified = (job: FileRow | undefined) => setStatus(job ? `Verified ${job.summary.totalRecords.toLocaleString()} records. Check the identity and network below.${job.hasSettings ? ` ${t('localdata_beside_found')}` : ''}` : 'No file selected.')
  const importPicked = async (pick: NonNullable<typeof picked>, pass: string) => {
    if (pick.retryId) { await walletDataCall('retry', { id: pick.retryId, password: pass }); setStatus('File verified. Earlier attempts are still stored.') }
    else verified(await walletDataCall<FileRow | undefined>('import', { token: pick.token, password: pass }))
    setPicked(null)
  }
  const chooseFile = () => { void run(async () => {
    const pick = await walletDataCall<{ token: string; fileName: string; encrypted: boolean } | undefined>('pick')
    if (!pick) { setStatus(''); return }
    if (pick.encrypted) { setPicked(pick); setStatus(''); window.setTimeout(() => passwordField.current?.focus(), 60); return }
    await importPicked(pick, '')
  }) }
  const openFile = () => { if (!picked) { chooseFile(); return }; const pick = picked, pass = openPass; void run(() => importPicked(pick, pass)) }
  // The wallet file first; then, when asked, this computer's settings and notes beside it.
  const saveSettingsBeside = async (): Promise<string> => {
    const { scope, wallet, originator } = localData
    if (!scope || !wallet) return t('localdata_beside_failed')
    try {
      const text = await sealLocalData(await withMessages(collectLocalData(scope.identityKey, scope.chain, { profileId: scope.profileId })), wallet, originator)
      const name = await walletDataCall<string>('saveSettings', { text })
      return t('localdata_beside_saved', { name })
    } catch { return t('localdata_beside_failed') }
  }
  const exportWallet = () => { const pass = password, settings = withSettings; void run(async () => {
    const saved = await session!.export(pass)
    if (!saved) { setStatus('Export cancelled. Your wallet data is unchanged.'); return }
    setStatus(settings ? `Encrypted wallet export saved. ${await saveSettingsBeside()}` : 'Encrypted wallet export saved.')
  }) }
  const bringSettings = async (job: FileRow) => {
    if (active.current) return
    let fileText: string | null = null
    try { fileText = await walletDataCall<string | null>('settings', { id: job.id }) } catch { /* said below */ }
    if (fileText) setSettingsSheet({ fileText })
    else setStatus(t('localdata_beside_missing'))
  }
  // Cmd/Ctrl+Enter runs the button that goes with the field: the passphrase opens a file, the confirmation exports.
  const passwordField = useRef<HTMLInputElement>(null), confirmationField = useRef<HTMLInputElement>(null)
  useSubmitShortcut(() => {
    const focused = document.activeElement
    if (focused === passwordField.current) openFile()
    else if (focused === confirmationField.current && session && exportReady) exportWallet()
  }, !busy && !confirm)
  // ?focus=wallet-data-save-passphrase (from Settings search): land on that field.
  useFocusTarget()
  const card = { p: 3, borderRadius: 4, bgcolor: 'background.paper', display: 'flex', flexDirection: 'column', gap: 1.5 } as const
  return <Box component="main" sx={{ maxWidth: 880, mx: 'auto', p: { xs: 2, sm: 3 } }}>
    <Button component={Link} to={session ? '/dashboard/wallet-settings' : '/recovery'} disabled={busy} size="small" startIcon={<ArrowBackIcon sx={{ '[dir="rtl"] &': { transform: 'scaleX(-1)' } }} />} sx={{ color: 'text.secondary', marginInlineStart: -1, mb: 2, gap: 0.75, '& .MuiButton-startIcon': { m: 0 } }}>{session ? t('wallet_data_back_settings') : t('wallet_data_back')}</Button>
    <Stack direction="row" alignItems="center" gap={1.5} sx={{ mb: 1 }}>
      <Typography variant="h1">Wallet data files</Typography>
      <Chip size="small" label={selectedNetwork === 'main' ? 'Mainnet' : selectedNetwork} sx={{ fontWeight: 600 }} />
    </Stack>
    {/* The essentials in one line; what's in the file, other wallets' files and the open formats behind the (i). */}
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, maxWidth: '68ch', textWrap: 'pretty' }}>
      A passphrase-locked copy of your wallet’s history, to keep as a backup or to move to another computer. Your keys aren’t in it, so keep your recovery phrase too.
      <InfoPopover label="About wallet data files" title="About wallet data files">
        <p>In the file: your transactions, coins and app records. To use the wallet, you also need your recovery phrase.</p>
        <p>Files saved by other BSV wallets open here too.</p>
        <p>They follow two open standards:{' '}
          <MuiLink component="button" type="button" onClick={() => void openUrl('https://brc.dev/38')} sx={{ verticalAlign: 'baseline', font: 'inherit' }}>BRC-38</MuiLink> for the data and{' '}
          <MuiLink component="button" type="button" onClick={() => void openUrl('https://brc.dev/39')} sx={{ verticalAlign: 'baseline', font: 'inherit' }}>BRC-39</MuiLink> for the passphrase lock.</p>
      </InfoPopover>
    </Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 3, maxWidth: '68ch' }}>{session ? (session.local ? 'Your wallet uses storage on this device.' : 'Saving first syncs your remote wallet to a separate copy on this device.') : 'You can check files and restore a separate copy before you sign in.'}</Typography>

    {/* The page's two jobs, side by side: save a copy of this wallet, and open a file. */}
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: session ? '1fr 1fr' : '1fr' }, gap: 2.5, mb: 3 }}>
      {session && <Paper component="section" aria-labelledby="wallet-data-save" elevation={0} sx={card}>
        <Stack direction="row" alignItems="center" gap={1.25}><DownloadOutlineIcon aria-hidden="true" sx={{ color: 'text.secondary' }} /><Typography id="wallet-data-save" variant="h5" component="h2">Save a copy of this wallet</Typography></Stack>
        <Typography variant="body2" color="text.secondary" sx={{ textWrap: 'pretty' }}>Locked with a passphrase you choose, at least 12 characters. You’ll need it to open the file again.</Typography>
        <TextField id="wallet-data-save-passphrase" fullWidth type="password" label="Passphrase for the file" value={password} onChange={e => setPassword(e.target.value)} disabled={busy} autoComplete="new-password" helperText={password && password.length < 12 ? `${12 - password.length} more characters` : ' '} />
        <TextField fullWidth type="password" label="Type it again" value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={busy} inputRef={confirmationField} autoComplete="new-password" error={mismatch} helperText={mismatch ? t('a11y_passphrase_mismatch') : ' '} />
        <FormControlLabel sx={{ mt: -0.5 }} control={<Checkbox checked={withSettings} onChange={event => setWithSettings(event.target.checked)} disabled={busy || !localData.wallet} />}
          label={<Typography variant="body2">{t('localdata_beside_option')}</Typography>} />
        <Button variant="contained" disabled={busy || !exportReady} onClick={exportWallet} aria-keyshortcuts={submitKeyShortcuts()} sx={{ alignSelf: 'flex-start', mt: 'auto' }}>Save wallet file…<SubmitHint /></Button>
      </Paper>}
      <Paper component="section" aria-labelledby="wallet-data-open" elevation={0} sx={card}>
        <Stack direction="row" alignItems="center" gap={1.25}><DocumentTextOutlineIcon aria-hidden="true" sx={{ color: 'text.secondary' }} /><Typography id="wallet-data-open" variant="h5" component="h2">Open a wallet file</Typography></Stack>
        {/* First the file; a locked one then asks for its passphrase, with Open beside it (stacked when narrow). */}
        {!picked
          ? <Button variant={session ? 'outlined' : 'contained'} size="large" disabled={busy} onClick={chooseFile} sx={{ alignSelf: 'flex-start', mt: 'auto' }}>Choose file…</Button>
          : <>
              <Stack direction="row" alignItems="center" gap={1.25} sx={{ px: 1.5, py: 1, borderRadius: 2.5, bgcolor: theme => theme.tokens.fillTertiary }}>
                <DocumentTextOutlineIcon aria-hidden="true" sx={{ fontSize: 20, color: 'text.secondary' }} />
                <Typography variant="body2" noWrap title={picked.fileName} sx={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{picked.fileName}</Typography>
                {!picked.retryId && <Button size="small" onClick={chooseFile} disabled={busy}>Change</Button>}
                <Button size="small" onClick={() => { setPicked(null); setOpenPass('') }} disabled={busy} sx={{ color: 'text.secondary' }}>Cancel</Button>
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} sx={{ mt: 'auto' }}>
                <TextField id="wallet-data-open-passphrase" fullWidth type="password" label="Passphrase for this file" value={openPass} onChange={e => setOpenPass(e.target.value)} disabled={busy} autoComplete="off" inputRef={passwordField} />
                <Button variant="contained" size="large" disabled={busy || !openPass} onClick={openFile} aria-keyshortcuts={submitKeyShortcuts()} sx={{ flexShrink: 0, minHeight: 56, whiteSpace: 'nowrap' }}>Open file<SubmitHint /></Button>
              </Stack>
            </>}
      </Paper>
    </Box>

    {/* Working: what is happening, and a safe way to stop. */}
    {busy && <Paper elevation={0} role="status" sx={{ ...card, flexDirection: 'row', alignItems: 'center', gap: 2, mb: 2 }}>
      <CircularProgress size={20} aria-hidden="true" />
      <Typography variant="body2" sx={{ flex: 1 }}>{status || t('a11y_working')}</Typography>
      <Button onClick={() => { session?.cancel(); void walletDataCall('cancel'); setStatus('Stopping after the current safe checkpoint…') }}>Cancel</Button>
    </Paper>}
    {!!status && !busy && <Alert severity="info" role="status" sx={{ mb: 2 }}>{status}</Alert>}

    <Typography variant="h5" component="h2" sx={{ mt: 2, mb: 1.5 }}>Files you’ve opened</Typography>
    {jobs.length === 0 && <EmptyState compact art={<FilesArt scale={0.75} />} title="No imported files yet." />}
    {jobs.map(job => <Paper key={job.id} elevation={0} sx={{ p: 2.5, mb: 2, borderRadius: 4, bgcolor: 'background.paper' }}>
      <Stack direction="row" alignItems="center" gap={1.5} sx={{ mb: 1 }}>
        <Box aria-hidden="true" sx={{ width: 40, height: 40, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: theme => theme.tokens.fillSecondary, flexShrink: 0 }}><DocumentTextOutlineIcon sx={{ fontSize: 20, color: 'text.secondary' }} /></Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" component="h3" noWrap title={job.fileName} sx={{ fontWeight: 600 }}>{job.fileName}</Typography>
          <Typography variant="caption" color="text.secondary">{new Date(job.createdAt).toLocaleString()}</Typography>
        </Box>
        <Chip size="small" label={STATE_LABELS[job.state] ?? job.state} sx={{ fontWeight: 600, ...(job.state === 'interrupted' ? { color: theme => theme.tokens.warning, bgcolor: theme => alpha(theme.tokens.warning, 0.14) } : {}) }} />
      </Stack>
      {job.summary && <>
        <Typography variant="body2" color="text.secondary">{[job.summary.chain === 'main' ? 'Mainnet' : job.summary.chain, `${job.summary.totalRecords.toLocaleString()} records`, job.summary.pendingTransactions ? `${job.summary.pendingTransactions} waiting to confirm` : ''].filter(Boolean).join(' · ')}</Typography>
        <Stack direction="row" alignItems="center" gap={1} sx={{ mt: 0.75 }}>
          <SigilFace recipient={job.summary.identityKey} kind="identity" size={20} />
          <Typography variant="caption" color="text.secondary" title={job.summary.identityKey} sx={{ fontFamily: theme => theme.fonts.mono }}>{`${job.summary.identityKey.slice(0, 10)}…${job.summary.identityKey.slice(-8)}`}{match(job) ? ' · this wallet' : ''}</Typography>
        </Stack>
        <Box component="details" sx={{ mt: 1, '& > summary': { cursor: 'pointer', typography: 'caption', color: 'text.secondary' } }}>
          <Typography component="summary">What’s in it</Typography>
          <Typography component="pre" variant="caption" sx={{ fontFamily: theme => theme.fonts.mono, whiteSpace: 'pre-wrap', mt: 1, mb: 0 }}>{Object.entries(job.summary.counts).map(([name, count]) => `${name}: ${count}`).join('\n')}</Typography>
        </Box>
        {!match(job) && <Alert severity="warning">This file belongs to a different wallet or network. You can still restore it as a separate copy.</Alert>}
      </>}
      {job.error && <Alert severity="warning" sx={{ mt: 1.5 }}>{job.error}</Alert>}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
      {job.hasSettings && session && match(job) && <Button variant="outlined" disabled={busy || !localData.wallet} onClick={() => void bringSettings(job)}>{t('localdata_bring_title')}</Button>}
      <Button disabled={busy} onClick={() => void run(async () => { const saved = await walletDataCall('saveOriginal', { id: job.id }); setStatus(saved ? 'Original wallet file saved.' : 'Save cancelled. The original file is still stored here.') })}>Save original file</Button>
      {job.summary && <Button disabled={busy || !exportReady} onClick={() => { const pass = password; void run(async () => { const saved = await walletDataCall('exportImport', { id: job.id, password: pass }); setStatus(saved ? 'Encrypted recovery file saved.' : 'Save cancelled. The recovery copy is still stored here.') }) }}>Save encrypted copy</Button>}
      {job.beforeId && <Button disabled={busy || !exportReady} onClick={() => { const pass = password; void run(async () => { const saved = await walletDataCall('exportBefore', { id: job.id, password: pass }); setStatus(saved ? 'Encrypted before-merge recovery point saved.' : 'Save cancelled. The recovery point is still stored here.') }) }}>Export before-merge recovery point</Button>}
      {['preparing', 'interrupted'].includes(job.state) ? <Button disabled={busy} onClick={() => { setOpenPass(''); setPicked({ token: '', fileName: job.fileName, encrypted: true, retryId: job.id }); window.setTimeout(() => passwordField.current?.focus(), 60) }}>Check file again</Button> : <>
        <Button disabled={busy || ['merging', 'activating'].includes(job.state)} onClick={() => void run(async () => { await walletDataCall('restore', { id: job.id }); setStatus('Separate copy restored and verified. Your current wallet is unchanged.') })}>Restore a separate copy</Button>
        <Button disabled={busy || !session || !match(job) || !['ready', 'restored', 'merging', 'merged'].includes(job.state)} onClick={() => setConfirm({ title: 'Merge into your current wallet?', body: 'A full recovery point is saved first. Records are matched in a separate copy, and only verified records reach your current storage. If a merge is interrupted, you can resume it.', action: async () => { await session!.merge(job.id); setStatus('Merge complete. The original file and recovery point are still stored.') } })}>{job.state === 'merging' ? 'Resume merge' : 'Merge into current wallet'}</Button>
        <Button disabled={busy || !match(job) || job.state === 'merging'} onClick={() => setConfirm({ title: 'Use this device copy as your main wallet?', body: 'This switches storage for the file’s exact identity and network. Your earlier storage and keys are kept. The wallet restarts to close old sessions, then you sign in with the matching keys.', action: async () => { if (session) await session.activate(job.id); else await walletDataCall('activate', { id: job.id, chain: selectedNetwork }); setStatus('Device copy selected. Restarting the wallet…'); await window.electronAPI.app.restart() } })}>Use as main wallet</Button>
      </>}
      </Box>
    </Paper>)}
    <LocalDataSheet open={!!settingsSheet} mode="bring" fileText={settingsSheet?.fileText ?? null} onClose={() => setSettingsSheet(null)} />
    <Dialog open={!!confirm} onClose={() => setConfirm(undefined)}><DialogTitle>{confirm?.title}</DialogTitle><DialogContent><DialogContentText>{confirm?.body}</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(undefined)}>Cancel</Button><Button onClick={() => { const action = confirm!.action; setConfirm(undefined); void run(action) }}>Continue</Button></DialogActions></Dialog>
  </Box>
}
