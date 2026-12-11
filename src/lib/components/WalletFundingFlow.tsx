import React, { useState, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Box,
  Typography,
  Button,
  CircularProgress,
  Alert,
  Paper
} from '@mui/material'

import { QRCodeSVG } from 'qrcode.react'
import {
  PublicKey,
  WalletInterface,
  WalletProtocol,
  Beef,
  InternalizeActionArgs,
  InternalizeOutput,
  PrivateKey,
  Utils
} from '@bsv/sdk'
import { toast } from '../utils/toast'
import AmountDisplay from './AmountDisplay'
import { useAmountUnit } from './AmountInput'
import getBeefForTxid from '../utils/getBeefForTxid'
import { wocFetch } from '../utils/RateLimitedFetch'
import { wocApiBase } from '../utils/woc'
import { RefreshIcon } from './icons'
import CopyButton from './CopyButton'
import { SkeletonBlock, SkeletonRegion } from './Skeleton'

const brc29ProtocolID: WalletProtocol = [2, '3241645161d8']

interface Utxo {
  txid: string
  vout: number
  satoshis: number
}

interface WoCAddressUnspentAll {
  error: string
  address: string
  script: string
  result: {
    height?: number
    tx_pos: number
    tx_hash: string
    value: number
    isSpentInMempoolTx: boolean
    status: string
  }[]
}

interface WalletFundingFlowProps {
  wallet: WalletInterface
  adminOriginator: string
  network: 'mainnet' | 'testnet'
  chain: 'main' | 'test' | 'ttn' | 'tstn'
  onFundingComplete: () => void
}

const WalletFundingFlow: React.FC<WalletFundingFlowProps> = ({
  wallet,
  adminOriginator,
  network,
  chain,
  onFundingComplete
}) => {
  const { t } = useTranslation()
  const { formatWithUnit } = useAmountUnit()
  const [paymentAddress, setPaymentAddress] = useState<string | null>(null)
  const [derivationPrefix, setDerivationPrefix] = useState<string>('')
  const [isGeneratingAddress, setIsGeneratingAddress] = useState(false)
  const [isCheckingPayment, setIsCheckingPayment] = useState(false)
  const [isProcessingPayment, setIsProcessingPayment] = useState(false)
  const [balance, setBalance] = useState<number>(0)
  const [pollingInterval, setPollingInterval] = useState<NodeJS.Timeout | null>(null)

  const derivationSuffix = Utils.toBase64(Utils.toArray('wallet-funding', 'utf8'))

  // Generate payment address from wallet identity key
  const generatePaymentAddress = useCallback(async () => {
    setIsGeneratingAddress(true)
    try {
      // Use a fixed derivation prefix for wallet funding
      const prefix = Utils.toBase64(Utils.toArray('initial-funding', 'utf8'))
      setDerivationPrefix(prefix)

      const { publicKey } = await wallet.getPublicKey({
        protocolID: brc29ProtocolID,
        keyID: prefix + ' ' + derivationSuffix,
        counterparty: 'anyone',
        forSelf: true
      }, adminOriginator)

      const address = PublicKey.fromString(publicKey).toAddress(network)
      setPaymentAddress(address)
      toast.success(t('wallet_funding_address_generated'))
    } catch (error: any) {
      console.error('Error generating payment address:', error)
      console.error('[WalletFundingFlow] Address failed:', error)
      toast.error(t('wallet_funding_failed_to_generate_address'))
    } finally {
      setIsGeneratingAddress(false)
    }
  }, [wallet, adminOriginator, network, derivationSuffix])

  // Fetch UTXOs for the payment address
  const getUtxosForAddress = async (address: string): Promise<Utxo[]> => {
    const response = await wocFetch.fetch(
      `${wocApiBase(chain)}/address/${address}/unspent/all`
    )
    const rp: WoCAddressUnspentAll = await response.json()
    const utxos: Utxo[] = rp.result
      .filter((r) => r.isSpentInMempoolTx === false)
      .map((r) => ({ txid: r.tx_hash, vout: r.tx_pos, satoshis: r.value }))
    return utxos
  }

  // Check for payment on the address
  const checkForPayment = useCallback(async () => {
    if (!paymentAddress) return

    setIsCheckingPayment(true)
    try {
      const utxos = await getUtxosForAddress(paymentAddress)
      const totalBalance = utxos.reduce((acc, utxo) => acc + utxo.satoshis, 0)
      setBalance(totalBalance)

      if (totalBalance > 0) {
        toast.info(t('wallet_funding_payment_detected', { amount: formatWithUnit(totalBalance) }))
      }
    } catch (error: any) {
      console.error('Error checking for payment:', error)
      console.error('[WalletFundingFlow] Payment check failed:', error)
      toast.error(t('wallet_funding_failed_to_check_payment'))
    } finally {
      setIsCheckingPayment(false)
    }
  }, [paymentAddress, network, chain, formatWithUnit])

  // Process the payment and internalize
  const processPayment = useCallback(async () => {
    if (!paymentAddress || balance === 0) {
      toast.error(t('wallet_funding_no_payment_to_process'))
      return
    }

    setIsProcessingPayment(true)

    try {
      const utxos = await getUtxosForAddress(paymentAddress)

      if (utxos.length === 0) {
        toast.error(t('wallet_funding_no_utxos_found'))
        setIsProcessingPayment(false)
        return
      }

      const txids = Array.from(new Set(utxos.map(o => o.txid)))

      // Merge BEEF for all inputs
      const beef = new Beef()
      for (const txid of txids) {
        const b = await getBeefForTxid(txid, chain)
        beef.mergeBeef(b)
      }

      console.log({ beef: beef.toLogString() })

      // Verify the derived address matches
      const { publicKey: derivedPubKey } = await wallet.getPublicKey({
        protocolID: brc29ProtocolID,
        keyID: derivationPrefix + ' ' + derivationSuffix,
        counterparty: new PrivateKey(1).toPublicKey().toString(),
        forSelf: true
      }, adminOriginator)

      const derivedAddress = PublicKey.fromString(derivedPubKey).toAddress(network)
      console.log('Address verification:', {
        paymentAddress,
        derivedAddress,
        match: paymentAddress === derivedAddress,
        keyID: derivationPrefix + ' ' + derivationSuffix
      })

      // Create InternalizeActionArgs for each transaction
      const txs = beef.txs.map((beefTx) => {
        const tx = beef.findAtomicTransaction(beefTx.txid)
        const relevantUtxos = utxos.filter(o => o.txid === beefTx.txid)
        if (relevantUtxos.length === 0) {
          return null
        }

        console.log({
          txid: tx.id('hex'),
          paymentAddress,
          derivationPrefix,
          derivationSuffix,
          relevantUtxos,
          outputs: relevantUtxos.map((o) => ({
            index: o.vout,
            lockingScript: tx.outputs[o.vout].lockingScript.toHex()
          }))
        })

        const outputs: InternalizeOutput[] = relevantUtxos.map(o => ({
          outputIndex: o.vout,
          protocol: 'wallet payment',
          paymentRemittance: {
            senderIdentityKey: new PrivateKey(1).toPublicKey().toString(),
            derivationPrefix,
            derivationSuffix
          }
        }))

        const args: InternalizeActionArgs = {
          tx: tx.toAtomicBEEF(),
          description: 'Wallet Initial Funding',
          outputs,
          labels: ['wallet-funding', 'inbound'],
        }

        return args
      }).filter((t) => t !== null)

      console.log({ txs })

      // Internalize each transaction
      for (const tx of txs) {
        try {
          console.log('Attempting to internalize:', {
            description: tx.description,
            outputCount: tx.outputs.length,
            outputs: tx.outputs.map(o => ({
              outputIndex: o.outputIndex,
              protocol: o.protocol,
              paymentRemittance: o.paymentRemittance
            }))
          })

          const response = await wallet.internalizeAction(tx, adminOriginator)
          console.log('Internalize response:', response)

          if (response?.accepted) {
            toast.success(t('wallet_funding_payment_accepted'))
          } else {
            toast.error(t('wallet_funding_payment_rejected'))
          }
        } catch (error: any) {
          console.error('Internalize error:', error)
          console.error('Full error object:', JSON.stringify(error, Object.getOwnPropertyNames(error), 2))
          console.error('[WalletFundingFlow] Payment failed:', error)
          toast.error(t('wallet_funding_payment_failed'))
          throw error
        }
      }

      // Funding complete
      onFundingComplete()
    } catch (e: any) {
      console.error(e)
      console.error('[WalletFundingFlow] Processing failed:', e)
      toast.error(t('wallet_funding_failed_to_process_payment'))
    } finally {
      setIsProcessingPayment(false)
    }
  }, [paymentAddress, balance, wallet, adminOriginator, network, chain, derivationPrefix, derivationSuffix, onFundingComplete])

  // Auto-generate address on mount
  useEffect(() => {
    if (!paymentAddress) {
      generatePaymentAddress()
    }
  }, [])

  // Start polling when address is available
  useEffect(() => {
    if (paymentAddress && !pollingInterval) {
      // Check immediately
      checkForPayment()

      // Then poll every 10 seconds
      const interval = setInterval(() => {
        checkForPayment()
      }, 10000)

      setPollingInterval(interval)

      return () => {
        clearInterval(interval)
      }
    }
  }, [paymentAddress, checkForPayment])

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingInterval) {
        clearInterval(pollingInterval)
      }
    }
  }, [pollingInterval])

  return (
    <Box>
      <Alert severity="info" sx={{ mb: 3 }}>
        {t('wallet_funding_send_bsv_info')}
      </Alert>

      {isGeneratingAddress ? (
        <SkeletonRegion label={t('a11y_generating_payment_address')}>
          <SkeletonBlock width="40%" height={12} sx={{ mb: 1 }} />
          <SkeletonBlock height={36} sx={{ mb: 2 }} />
          <Box sx={{ display: 'flex', justifyContent: 'center', mb: 3 }}>
            <SkeletonBlock width={216} height={216} radius={8} />
          </Box>
        </SkeletonRegion>
      ) : paymentAddress ? (
        <>
          <Typography id="wallet-funding-address-label" variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('wallet_funding_your_payment_address')}:
          </Typography>
          <Box role="group" aria-labelledby="wallet-funding-address-label" sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
            <Typography
              variant="body2"
              // Truncated on one line, so the full address is in the title too.
              title={paymentAddress}
              sx={{
                fontFamily: theme => theme.fonts.mono,
                bgcolor: 'action.hover',
                py: 1,
                px: 2,
                borderRadius: 1,
                flexGrow: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {paymentAddress}
            </Typography>
            <CopyButton value={paymentAddress} label={t('funding_copy_address')} sx={{ ml: 1 }} />
          </Box>

          <Box sx={{ display: 'flex', justifyContent: 'center', mb: 3 }}>
            {/* QR stays dark-on-white in both modes so it scans; the white tile is intentional. */}
            <Paper elevation={0} sx={{ p: 1, backgroundColor: '#ffffff', display: 'inline-block' }}>
              <QRCodeSVG value={paymentAddress} size={200} bgColor="#ffffff" fgColor="#000000" title={t('a11y_payment_address_qr')} role="img" />
            </Paper>
          </Box>

          <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
            <Button
              variant="outlined"
              onClick={checkForPayment}
              disabled={isCheckingPayment}
              startIcon={isCheckingPayment ? <CircularProgress size={20} aria-hidden="true" /> : <RefreshIcon aria-hidden="true" />}
              fullWidth
            >
              {t('wallet_funding_check_for_payment')}
            </Button>
            <Button
              variant="contained"
              onClick={processPayment}
              disabled={isProcessingPayment || balance === 0}
              aria-busy={isProcessingPayment}
              fullWidth
            >
              {isProcessingPayment ? <CircularProgress size={24} aria-label={t('a11y_processing_payment')} /> : t('wallet_funding_complete_funding')}
            </Button>
          </Box>

          {/* Polled balance updates are announced without moving focus (WCAG 4.1.3). */}
          <Typography role="status" aria-live="polite" variant="body1" color="text.primary" sx={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
            {t('wallet_funding_detected_balance')}: <strong>{balance === 0 ? t('wallet_funding_waiting_for_payment') : <AmountDisplay>{balance}</AmountDisplay>}</strong>
          </Typography>

          {balance > 0 && (
            <Alert severity="success" sx={{ mt: 2 }}>
              {t('wallet_funding_payment_detected_click_complete')}
            </Alert>
          )}
        </>
      ) : (
        <Alert severity="error">
          {t('wallet_funding_failed_to_generate_address_try_again')}
        </Alert>
      )}
    </Box>
  )
}

export default WalletFundingFlow
