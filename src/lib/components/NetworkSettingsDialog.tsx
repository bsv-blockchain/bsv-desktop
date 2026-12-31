import React, { useCallback, useContext, useEffect, useState } from 'react'
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Divider, Tooltip,
  CircularProgress,
  FormControlLabel, Stack, Switch, TextField, Typography,
} from '@mui/material'

import { toast } from '../utils/toast'
import { PublicKey } from '@bsv/sdk'
import { alpha, useTheme } from '@mui/material/styles'
import { WalletContext } from '../WalletContext'
import BottomSheet from './BottomSheet'
import { useSubmitShortcut } from './shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../pages/Dashboard/SubmitHint'
import { DEFAULT_MESSAGE_BOX_URL, defaultNetworkSettings, isTtnMessageBox, NETWORKS, normalizeNetworkSettings, type NetworkSettings, type WalletNetwork } from '../networkConfig'
import { CheckmarkIcon, ChevronDownIcon } from './icons'
import NetworkIcon from './NetworkIcon'
import { focusSettingsTarget, OPEN_NETWORK_SETTINGS_EVENT, type OpenNetworkSettingsDetail } from '../pages/Dashboard/Settings/useFocusTarget'


/**
 * The sheet edits mandalaOverlays[0]. Both fields empty clears it; both set
 * must pass the shared validator and lie on the curve. Throws a user-facing message.
 */
function withMandalaOverlay(network: WalletNetwork, form: NetworkSettings, url: string, identityKey: string): NetworkSettings {
  const rest = (form.mandalaOverlays || []).slice(1)
  const trimmedUrl = url.trim()
  const trimmedKey = identityKey.trim()
  if (!trimmedUrl && !trimmedKey) return { ...form, mandalaOverlays: rest }
  if (!trimmedUrl || !trimmedKey) throw new Error('Enter both the Mandala overlay URL and its identity key, or leave both empty.')
  const normalized = normalizeNetworkSettings(network, { ...form, mandalaOverlays: [{ url: trimmedUrl, identityKey: trimmedKey }, ...rest] })
  try { PublicKey.fromString(normalized.mandalaOverlays[0].identityKey) } catch {
    throw new Error("The Mandala overlay identity key isn't a valid public key. Check it and try again.")
  }
  return normalized
}

/**
 * Opened by Settings or the native Network menu. `openNetworkSettings('network-arcade-url')`
 * (Settings search, the ⌘K palette) opens it at that field: its section expands and focus lands on it.
 */
const NetworkSettingsDialog: React.FC = () => {
  const { chain, managers, networkSettings, switchingNetwork, applyNetworkSettings } = useContext(WalletContext)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<WalletNetwork>(chain)
  const [form, setForm] = useState<NetworkSettings>(networkSettings[chain])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [overlayUrl, setOverlayUrl] = useState(networkSettings[chain]?.mandalaOverlays?.[0]?.url ?? '')
  const [overlayKey, setOverlayKey] = useState(networkSettings[chain]?.mandalaOverlays?.[0]?.identityKey ?? '')
  const [proxyEnabled, setProxyEnabled] = useState(false)
  const [proxyUrl, setProxyUrl] = useState('')
  const [restartRequired, setRestartRequired] = useState(false)
  const [proxySaving, setProxySaving] = useState(false)
  const [servicesOpen, setServicesOpen] = useState(false)
  /** A field to land on once the sheet is open (a new object each time, so asking twice works). */
  const [focusRequest, setFocusRequest] = useState<{ anchor: string } | null>(null)
  const theme = useTheme()
  const busy = saving || switchingNetwork
  const loadForm = useCallback((settings: NetworkSettings) => {
    setForm(settings)
    setOverlayUrl(settings.mandalaOverlays?.[0]?.url ?? '')
    setOverlayKey(settings.mandalaOverlays?.[0]?.identityKey ?? '')
  }, [])

  const openSettings = useCallback((event?: unknown) => {
    const focus = event instanceof CustomEvent ? (event.detail as OpenNetworkSettingsDetail | null)?.focus : undefined
    setSelected(chain)
    loadForm(networkSettings[chain])
    setError('')
    // "Advanced" opens for TSTN (its services need filling in) and when a search lands on one of its fields.
    setServicesOpen(chain === 'tstn' || !!focus)
    setFocusRequest(focus ? { anchor: focus } : null)
    setOpen(true)
    if (window.electronAPI?.network) {
      void window.electronAPI.network.getProxySettings().then(settings => {
        setProxyEnabled(settings.mode === 'fixed_servers')
        setProxyUrl(settings.proxyRules || settings.lastProxyRules || '')
        setRestartRequired(Boolean(settings.restartRequired))
      }).catch(() => setError("Couldn't load proxy settings."))
    }
  }, [chain, networkSettings, loadForm])

  useEffect(() => {
    window.addEventListener(OPEN_NETWORK_SETTINGS_EVENT, openSettings)
    window.electronAPI?.network?.onOpenSettings(openSettings)
    return () => {
      window.removeEventListener(OPEN_NETWORK_SETTINGS_EVENT, openSettings)
      window.electronAPI?.network?.removeOpenSettingsListener(openSettings)
    }
  }, [openSettings])

  // Asked for a field: wait for the sheet and its section to open, then land on it.
  useEffect(() => {
    if (!open || !focusRequest) return
    return focusSettingsTarget(focusRequest.anchor, { color: theme.tokens?.focusRing || theme.palette.primary.main })
  }, [open, focusRequest]) // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (network: WalletNetwork) => {
    setSelected(network)
    setServicesOpen(network === 'tstn')
    loadForm(networkSettings[network])
    setError('')
  }
  const update = (field: keyof NetworkSettings, value: string) => {
    setForm(previous => ({ ...previous, [field]: value }))
    setError('')
  }
  const ttnHostMissing = selected === 'ttn' && form.useMessageBox !== false && !isTtnMessageBox(form.messageBoxUrl)
  const save = async () => {
    if (busy || ttnHostMissing) return
    let settings: NetworkSettings
    try { settings = withMandalaOverlay(selected, form, overlayUrl, overlayKey) } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check the Mandala overlay settings and try again.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await applyNetworkSettings(selected, settings)
      toast.success(`${NETWORKS.find(network => network.id === selected)?.label} is ready.`)
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't apply these settings. Check the URLs and try again.")
    } finally { setSaving(false) }
  }
  // Cmd/Ctrl+Enter saves (or switches network), as the sheet's primary button does.
  // The button says what it will do: switch to the picked network, save edited services on this
  // one, or (nothing changed) just close.
  const current = networkSettings[chain]
  const servicesChanged = selected === chain && (JSON.stringify(form) !== JSON.stringify(current) ||
    overlayUrl !== (current?.mandalaOverlays?.[0]?.url ?? '') || overlayKey !== (current?.mandalaOverlays?.[0]?.identityKey ?? ''))
  const nothingToDo = selected === chain && !servicesChanged
  useSubmitShortcut(() => { if (nothingToDo) setOpen(false); else void save() }, open && !busy && (nothingToDo || !!managers.permissionsManager))
  const saveProxy = async () => {
    setProxySaving(true)
    try {
      const result = await window.electronAPI.network.setProxySettings({
        mode: proxyEnabled ? 'fixed_servers' : 'direct',
        proxyRules: proxyEnabled ? proxyUrl.trim() : '',
        lastProxyRules: proxyUrl.trim(),
      })
      if (!result.success) throw new Error(result.error || "Couldn't save proxy settings. Try again.")
      setRestartRequired(Boolean(result.restartRequired))
      toast.success(result.restartRequired ? 'Proxy saved. Restart to finish.' : 'Proxy applied.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't save proxy settings. Try again.") }
    finally { setProxySaving(false) }
  }


  return (
    <BottomSheet open={open} onClose={() => setOpen(false)} busy={busy} title="Network & services"
      description="Each network has its own balance and payment history. Your wallet identity stays the same."
      actions={<>
        {!nothingToDo && <Button variant="outlined" size="large" sx={{ flex: 1 }} disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>}
        <Button size="large" sx={{ flex: 1 }} variant="contained" disabled={busy || ttnHostMissing || (!nothingToDo && !managers.permissionsManager)} onClick={nothingToDo ? () => setOpen(false) : save}
          aria-busy={busy} aria-keyshortcuts={submitKeyShortcuts()}
          startIcon={busy ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}>
          {busy ? 'Opening wallet…' : selected !== chain ? 'Switch network' : servicesChanged ? 'Save services' : 'Close'}
          {!busy && <SubmitHint />}
        </Button>
      </>}>
        <Stack spacing={2.5}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 15rem), 1fr))', gap: 1.5 }}>
            {NETWORKS.map(network => (
              // Test networks say what each is for on hover (and to screen readers, as a description).
              <Tooltip key={network.id} title={busy ? '' : network.hint ?? ''} describeChild placement="top" enterDelay={400} disableHoverListener={!network.hint} disableFocusListener={!network.hint}>
              <Button disabled={busy} onClick={() => choose(network.id)}
                aria-pressed={selected === network.id}
                sx={{ textTransform: 'none', textAlign: 'left', justifyContent: 'flex-start', py: 1.5, px: 2, borderRadius: 3,
                  // Selection is shown by fill plus the check icon, not by an outline.
                  bgcolor: theme => selected === network.id ? alpha(theme.palette.info.main, 0.12) : theme.tokens.fillTertiary,
                  '&:hover': { bgcolor: theme => selected === network.id ? alpha(theme.palette.info.main, 0.16) : theme.tokens.fillSecondary } }}>
                <Box aria-hidden="true" sx={{ width: 40, height: 40, mr: 1.75, flexShrink: 0, borderRadius: 2.5, display: 'grid', placeItems: 'center', // Test networks wear their orange tile always (as their icon does); Mainnet's tile turns blue when picked.
                  bgcolor: theme => network.id !== 'main' ? alpha(theme.palette.warning.main, 0.16) : selected === network.id ? alpha(theme.palette.info.main, 0.16) : theme.tokens.fillSecondary,
                  color: network.id !== 'main' ? 'warning.main' : selected === network.id ? 'info.main' : 'text.primary' }}><NetworkIcon network={network.id} sx={{ fontSize: 21 }} /></Box>
                <Stack sx={{ flex: 1 }} spacing={0.5}>
                  <Typography variant="subtitle1" color="text.primary" sx={{ fontWeight: selected === network.id ? 600 : undefined }}>{network.label}</Typography>
                  <Typography variant="caption" color="text.secondary">{network.description}</Typography>
                </Stack>
                {/* the picked one: a solid ink circle with the check cut out of it (white on dark, black on light) */}
                {selected === network.id && <Box aria-hidden="true" sx={{ width: 26, height: 26, ml: 1, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'text.primary', color: 'background.paper' }}><CheckmarkIcon sx={{ fontSize: 17 }} /></Box>}
              </Button>
              </Tooltip>
            ))}
          </Box>
          {selected !== 'main' && <Alert severity="info">This network uses test coins. They have no monetary value.</Alert>}
          {selected === 'tstn' && <Alert severity="info">Add your TSTN Arcade and ChainTracks URLs below before switching. Add an address explorer API to receive address payments.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <Accordion expanded={servicesOpen} onChange={(_, expanded) => setServicesOpen(expanded)} disableGutters elevation={0}
            sx={{ bgcolor: theme => theme.tokens.fillTertiary, borderRadius: '16px !important', '&:before': { display: 'none' } }}>
            <AccordionSummary expandIcon={<ChevronDownIcon />}><Typography variant="subtitle1">Advanced</Typography></AccordionSummary>
            <AccordionDetails>
              {/* One "Advanced" section: the network's wallet services, then this computer's connection proxy. */}
              <Stack spacing={2}>
                <Typography variant="subtitle2" component="h3">Wallet services</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: '4px !important' }}>Saved separately for each network.</Typography>
                <TextField id="network-arcade-url" label="Arcade URL" value={form.arcadeUrl} onChange={event => update('arcadeUrl', event.target.value)} disabled={busy} fullWidth />
                <TextField id="network-chaintracks-url" label="ChainTracks URL" value={form.chaintracksUrl} onChange={event => update('chaintracksUrl', event.target.value)} disabled={busy} fullWidth helperText="Blockchain headers and payment verification" />
                <TextField id="network-explorer-url" label="Address explorer API URL" value={form.whatsOnChainUrl} onChange={event => update('whatsOnChainUrl', event.target.value)} disabled={busy} fullWidth helperText="WhatsOnChain compatible API, including its /v1/bsv/network path" />
                <FormControlLabel label="Use Message Box for identity payments" control={<Switch id="network-use-message-box" checked={form.useMessageBox !== false} onChange={event => setForm(previous => ({ ...previous, useMessageBox: event.target.checked }))} disabled={busy} />} />
                <TextField id="network-message-box-url" label="Message Box URL" value={selected === 'ttn' && form.messageBoxUrl === DEFAULT_MESSAGE_BOX_URL ? '' : form.messageBoxUrl}
                  onChange={event => update('messageBoxUrl', event.target.value)} disabled={busy || form.useMessageBox === false}
                  error={ttnHostMissing} fullWidth helperText={selected === 'ttn'
                    ? 'Use a separate HTTPS address for TeraTestNet or leave Message Box off.'
                    : `Leave empty to use ${DEFAULT_MESSAGE_BOX_URL}`} />
                <TextField id="network-mandala-url" label="Mandala overlay URL (optional)" value={overlayUrl} onChange={event => { setOverlayUrl(event.target.value); setError('') }} disabled={busy} fullWidth helperText="The overlay that accepts Mandala tokens on this network. Leave both Mandala fields empty to refuse Mandala tokens." />
                <TextField id="network-mandala-key" label="Mandala overlay identity key" value={overlayKey} onChange={event => { setOverlayKey(event.target.value); setError('') }} disabled={busy} fullWidth helperText="The overlay operator's 66-character compressed public key" inputProps={{ spellCheck: false, autoCapitalize: 'off' }} />
                <TextField id="network-storage-url" label="Remote wallet storage URL (optional)" value={form.storageUrl} onChange={event => update('storageUrl', event.target.value)} disabled={busy} fullWidth helperText="Leave empty to keep your wallet data on this device." />
                <Button id="network-restore-defaults" size="small" onClick={() => loadForm(defaultNetworkSettings(selected))} disabled={busy} sx={{ alignSelf: 'flex-start' }}>Restore defaults</Button>
                {window.electronAPI?.network && <>
                  <Divider sx={{ my: 1 }} />
                  <Typography variant="subtitle2" component="h3">Connection proxy</Typography>
                  <FormControlLabel label="Use HTTP proxy" control={<Switch id="network-proxy" checked={proxyEnabled} onChange={event => setProxyEnabled(event.target.checked)} disabled={proxySaving || busy} />} />
                  <TextField id="network-proxy-url" label="HTTP proxy URL" placeholder="http://127.0.0.1:8080" value={proxyUrl} onChange={event => setProxyUrl(event.target.value)} disabled={!proxyEnabled || proxySaving || busy} fullWidth />
                  {restartRequired && <Alert severity="warning">Restart to apply this proxy to background wallet services.</Alert>}
                  <Stack direction="row" spacing={1}>
                    <Button size="small" onClick={saveProxy} disabled={proxySaving || busy}>Save proxy</Button>
                    {restartRequired && <Button size="small" color="warning" onClick={() => window.electronAPI.app.restart()} disabled={busy}>Restart</Button>}
                  </Stack>
                </>}
              </Stack>
            </AccordionDetails>
          </Accordion>
        </Stack>
    </BottomSheet>
  )
}
export default NetworkSettingsDialog
