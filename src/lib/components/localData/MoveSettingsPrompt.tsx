/**
 * After a wallet is restored on a new computer: "Moving from another computer? Bring your
 * settings and notes", once, gently, dismissible (services/localData/movePrompt.ts decides when).
 *
 * When the wallet data file opened here had a settings file beside it, that one is offered
 * straight away; otherwise the person picks the file they saved on the old computer.
 *
 * Renders nothing until it knows, and nothing at all for a wallet that already has its data here.
 */
import { useEffect, useState } from 'react'
import { Box, Button, Paper, Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { dismissMovePrompt, hasLocalDataFor, shouldOfferMove } from '../../services/localData'
import LocalDataSheet from './LocalDataSheet'
import { useLocalDataWallet } from './useLocalDataWallet'

interface WaitingSettings { id: string }

/** A wallet data file opened on this computer, for this wallet, that brought a settings file. */
async function findWaitingSettings (identityKey: string): Promise<WaitingSettings | null> {
  try {
    const api = (window as any).electronAPI?.walletData
    if (!api?.call) return null
    const jobs: any[] = await api.call('list', {})
    const job = Array.isArray(jobs) ? jobs.find(row => row?.hasSettings && row?.summary?.identityKey?.toLowerCase() === identityKey.toLowerCase()) : null
    return job?.id ? { id: job.id } : null
  } catch { return null }
}

async function readWaitingSettings (id: string): Promise<string | null> {
  try { return await (window as any).electronAPI?.walletData?.call('settings', { id }) ?? null } catch { return null }
}

export default function MoveSettingsPrompt () {
  const { t } = useTranslation()
  const { scope, wallet, originator } = useLocalDataWallet()
  const [offer, setOffer] = useState<{ waiting: WaitingSettings | null } | null>(null)
  const [sheet, setSheet] = useState<{ fileText: string | null } | null>(null)
  const identityKey = scope?.identityKey ?? ''
  const chain = scope?.chain ?? ''

  useEffect(() => {
    setOffer(null)
    if (!identityKey || !wallet) return
    let live = true
    void (async () => {
      // Cheap checks first: dismissed, or the data is already here.
      if (!shouldOfferMove({ identityKey, chain, walletHasHistory: true })) return
      const waiting = await findWaitingSettings(identityKey)
      let walletHasHistory = false
      if (!waiting) {
        try {
          const page = await (wallet as any).listActions({ labels: [], limit: 1 }, originator)
          walletHasHistory = (page?.totalActions ?? page?.actions?.length ?? 0) > 0
        } catch { walletHasHistory = false }
      }
      if (live && shouldOfferMove({ identityKey, chain, walletHasHistory, settingsWaiting: !!waiting })) setOffer({ waiting })
    })()
    return () => { live = false }
  }, [identityKey, chain, wallet, originator])

  if (!offer || !identityKey) return null

  const dismiss = () => { dismissMovePrompt(identityKey); setOffer(null) }
  const bring = async () => setSheet({ fileText: offer.waiting ? await readWaitingSettings(offer.waiting.id) : null })
  const closeSheet = () => {
    setSheet(null)
    // Brought in: the question has been answered.
    if (hasLocalDataFor(identityKey, chain)) dismiss()
  }

  return <>
    <Paper component="section" aria-labelledby="localdata-move-heading" elevation={0} sx={{ p: 2.5, borderRadius: 4, bgcolor: 'background.paper' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} alignItems={{ xs: 'flex-start', sm: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id="localdata-move-heading" variant="subtitle1" component="h2" sx={{ fontWeight: 600 }}>{t('localdata_move_title')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textWrap: 'balance' }}>{offer.waiting ? t('localdata_move_body_waiting') : t('localdata_move_body')}</Typography>
        </Box>
        <Stack direction="row" gap={1} sx={{ flexShrink: 0 }}>
          <Button onClick={dismiss} sx={{ borderRadius: 999 }}>{t('localdata_move_not_now')}</Button>
          <Button variant="contained" disableElevation onClick={() => void bring()} sx={{ borderRadius: 999, fontWeight: 600 }}>{t('localdata_move_bring')}</Button>
        </Stack>
      </Stack>
    </Paper>
    <LocalDataSheet open={!!sheet} mode="bring" fileText={sheet?.fileText ?? null} onClose={closeSheet} />
  </>
}
