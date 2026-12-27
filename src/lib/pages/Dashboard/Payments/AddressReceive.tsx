import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Stack, TextField, Typography } from '@mui/material'

import { P2PKH, PrivateKey, PublicKey, Utils } from '@bsv/sdk'
import { QRCodeSVG } from 'qrcode.react'
import { showArrival } from '../../../components/outcome/arrival'
import { useTranslation } from 'react-i18next'
import { SkeletonBlock, SkeletonRegion } from '../../../components/Skeleton'
import CopyTextButton from '../CopyTextButton'
import { WalletContext } from '../../../WalletContext'
import { beginUserWalletOperation } from '../../../services/httpBridgeSession'
import getBeefForTxid from '../../../utils/getBeefForTxid'
import { wocApiBase } from '../../../utils/woc'
import { wocFetch } from '../../../utils/RateLimitedFetch'
import { PAYMENT_PROTOCOL } from './broadcast'
import { RefreshIcon } from '../../../components/icons'
import { tonal } from './groupStyles'
import { fromAddressLabel, payerAddressOf } from '../../../components/sigil/sigilModel'

/** Who paid, as a from-address label, so the row can show them and offer to save them. */
const payerLabel = (tx: Parameters<typeof payerAddressOf>[0], chain: string): string[] => { const payer = payerAddressOf(tx, chain); return payer ? [fromAddressLabel(payer)] : [] }

const SUFFIX = Utils.toBase64(Utils.toArray('legacy', 'utf8'))
/** Preserve the original date derivation so existing desktop/mobile deposits remain recoverable. */
export const addressDate = (offset = 0) => { const date = new Date(); date.setDate(date.getDate() - offset); return date.toISOString().slice(0, 10) }
const prefixFor = (date: string) => Utils.toBase64(Utils.toArray(date, 'utf8'))

export default function AddressReceive({ identity, onSuccess }: { identity: string; onSuccess: (message: string) => void }) {
  const { t } = useTranslation()
  // Read inside the callbacks below, so a language change doesn't re-derive the address or re-run the check.
  const tRef = useRef(t)
  tRef.current = t
  const { managers, chain, adminOriginator, switchingNetwork } = useContext(WalletContext)
  const wallet = managers.permissionsManager
  const storageKey = `payment-address-dates-v1:${identity}:${chain}`
  const [date, setDate] = useState(addressDate())
  const [address, setAddress] = useState('')
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const mounted = useRef(true)
  const derive = useCallback(async (value: string) => {
    if (!wallet) throw new Error(tRef.current('addrrecv_unlock'))
    const { publicKey } = await wallet.getPublicKey({ protocolID: PAYMENT_PROTOCOL, keyID: `${prefixFor(value)} ${SUFFIX}`, counterparty: 'anyone', forSelf: true }, adminOriginator)
    return PublicKey.fromString(publicKey).toAddress(chain === 'main' ? 'mainnet' : 'testnet')
  }, [wallet, chain, adminOriginator])
  useEffect(() => {
    let alive = true
    setAddress(''); setLoading(true); setError(''); setChecked(false)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > addressDate()) { setError(tRef.current('addrrecv_date_invalid')); setLoading(false); return }
    derive(date).then(value => {
      if (!alive) return
      // Persist before displaying an address. A payer can use an old QR months later.
      const dates = JSON.parse(localStorage.getItem(storageKey) || '[]')
      if (!Array.isArray(dates)) throw new Error(tRef.current('addrrecv_history_unreadable'))
      localStorage.setItem(storageKey, JSON.stringify([...new Set([...dates.filter((item: unknown) => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item)), date])]))
      setAddress(value)
    }).catch(error => { if (alive) setError((error as Error).message) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [date, derive, storageKey])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  const check = useCallback(async (manual = false) => {
    if (!wallet || switchingNetwork || inFlight.current) return
    inFlight.current = true; setChecking(true)
    if (manual) setError('')
    let release: (() => void) | undefined
    try {
      release = beginUserWalletOperation()
      const remembered = JSON.parse(localStorage.getItem(storageKey) || '[]')
      const dates = [...new Set([date, ...Array.from({ length: 4 }, (_, i) => addressDate(i)), ...(Array.isArray(remembered) ? remembered : [])])] as string[]
      let count = 0, amount = 0, lastTxid = ''
      for (const value of dates) {
        if (!mounted.current) return
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) continue
        const paymentAddress = await derive(value)
        const response = await wocFetch.fetch(`${wocApiBase(chain)}/address/${paymentAddress}/unspent/all`)
        if (!response.ok) throw new Error(tRef.current('addrrecv_service_error', { status: response.status }))
        const result = await response.json()
        if (!Array.isArray(result.result)) throw new Error(tRef.current('addrrecv_service_unexpected'))
        const actions = await wallet.listActions({ labels: [paymentAddress], labelQueryMode: 'all', includeOutputs: true, limit: 1000 }, adminOriginator)
        const recorded = new Set(actions.actions.flatMap(action => (action.outputs || []).map(output => `${action.txid}.${output.outputIndex}`)))
        const utxos = result.result.filter((output: any) => output.isSpentInMempoolTx === false && /^[a-f0-9]{64}$/i.test(output.tx_hash) && Number.isSafeInteger(output.tx_pos) && output.tx_pos >= 0 && !recorded.has(`${output.tx_hash}.${output.tx_pos}`))
        for (const txid of [...new Set(utxos.map((output: any) => output.tx_hash))] as string[]) {
          const beef = await getBeefForTxid(txid, chain)
          const tx = beef.findAtomicTransaction(txid)
          if (!tx) throw new Error(tRef.current('addrrecv_proof_missing'))
          const relevant = utxos.filter((output: any) => output.tx_hash === txid)
          const expectedScript = new P2PKH().lock(paymentAddress).toHex()
          if (relevant.some((output: any) => tx.outputs[output.tx_pos]?.lockingScript.toHex() !== expectedScript || tx.outputs[output.tx_pos]?.satoshis !== output.value)) throw new Error(tRef.current('addrrecv_inconsistent'))
          const accepted = await wallet.internalizeAction({ tx: tx.toAtomicBEEF(), description: 'Received BSV at address', outputs: relevant.map((output: any) => ({ outputIndex: output.tx_pos, protocol: 'wallet payment' as const, paymentRemittance: { senderIdentityKey: new PrivateKey(1).toPublicKey().toString(), derivationPrefix: prefixFor(value), derivationSuffix: SUFFIX } })), labels: ['legacy', 'inbound', paymentAddress, `ts:${Date.now()}`, ...payerLabel(tx, chain)] }, adminOriginator)
          if (!accepted.accepted) throw new Error(tRef.current('addrrecv_not_accepted'))
          count++
          lastTxid = txid
          for (const output of relevant) amount += tx.outputs[output.tx_pos].satoshis!
        }
      }
      if (!mounted.current) return
      setChecked(true)
      if (count) {
        window.dispatchEvent(new CustomEvent('balance-changed'))
        const message = tRef.current(count === 1 ? 'addrrecv_received_one' : 'addrrecv_received_many', { count })
        if (!Number.isSafeInteger(amount) || amount <= 0 || !showArrival({ amount, message: count > 1 ? message : undefined, txid: count === 1 ? lastTxid : undefined })) onSuccess(message)
      }
    } catch (error) { if (mounted.current) setError((error as Error).message || tRef.current('addrrecv_check_failed')) } finally { release?.(); inFlight.current = false; if (mounted.current) setChecking(false) }
  }, [wallet, switchingNetwork, storageKey, date, derive, chain, adminOriginator, onSuccess])
  useEffect(() => { if (!address) return; void check(); const timer = setInterval(() => { if (!document.hidden) void check() }, 30_000); return () => clearInterval(timer) }, [address, check])

  return <Stack spacing={2.5}>
    <Box sx={{ textAlign: 'center' }}><Typography variant="h5" component="h2">{t('addrrecv_title')}</Typography><Typography color="text.secondary" variant="body2" sx={{ mt: 1, mx: 'auto', maxWidth: 400, textWrap: 'balance' }}>{t('addrrecv_body')}</Typography></Box>
    {error && <Alert severity="error">{error}</Alert>}
    <Box sx={{ textAlign: 'center', py: 2 }}>{loading ? <SkeletonRegion label={t('a11y_pay_loading_address')} sx={{ display: 'inline-flex' }}><SkeletonBlock width={254} height={254} radius={12} /></SkeletonRegion> : address && <Box sx={{ display: 'inline-flex', p: 2, bgcolor: '#fff', borderRadius: 3 }}>{/* QR codes stay dark on a white tile in both modes so they scan. */}<QRCodeSVG value={address} size={220} level="M" marginSize={1} role="img" aria-label={t('a11y_pay_address_qr')} /></Box>}</Box>
    {address && <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 2 }}><Typography variant="caption" component="p" sx={{ fontFamily: theme => theme.fonts.mono, wordBreak: 'break-all', textAlign: 'center' }}>{address}</Typography><CopyTextButton fullWidth variant="contained" sx={{ mt: 1.5 }} value={address} onFailed={() => setError(t('addrrecv_copy_failed'))}>{t('contacts_copy_address')}</CopyTextButton></Box>}
    <Button sx={tonal} aria-busy={checking} startIcon={checking ? <CircularProgress size={17} aria-hidden="true" /> : <RefreshIcon />} onClick={() => void check(true)} disabled={checking || loading || switchingNetwork}>{checking ? t('payments_v2_checking') : t('addrrecv_check')}</Button>
    {checked && !checking && <Typography variant="body2" color="text.secondary" textAlign="center" role="status">{t('addrrecv_checked')}</Typography>}
    <TextField type="date" size="small" label={t('addrrecv_older_label')} value={date} onChange={event => setDate(event.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: addressDate(), min: '2009-01-03' }} helperText={t('addrrecv_older_help')} />
  </Stack>
}
