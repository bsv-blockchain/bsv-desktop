/**
 * One contact: who they are, Pay, Request and Message (people only), star, rename, copy their key or address, the
 * payments between you (with what they add up to), and Remove (with Undo). What people come for
 * first (paying them) is the first button; removing is last and quiet.
 *
 * Payments are found by the labels the wallet writes (contactPayments.ts): sent ones for everyone,
 * received ones for addresses only, since a payment from a person doesn't say who sent it.
 */
import { useContext, useEffect, useState } from 'react'
import { Box, Button, ButtonBase, IconButton, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import type { WalletAction } from '@bsv/sdk'

import BottomSheet from '../../../components/BottomSheet'
import { ChatbubbleOutlineIcon, CheckmarkIcon, CloseIcon, CopyOutlineIcon, PencilOutlineIcon, StarIcon, StarOutlineIcon, CloudOfflineOutlineIcon } from '../../../components/icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'
import { ActivityList } from '../Activity'
import { copyFromCommand } from '../copyCommand'
import { useHideBalance } from '../activity/useHideBalance'
import ContactAvatar from './ContactAvatar'
import { cleanName, contactLabel, NAME_MAX, type Contact } from './contactsModel'
import { useContacts } from './useContacts'
import { InCommon } from '../Messages/InCommon'
import { permissionFor, useRequestPermissions } from '../Payments/useRequestPermissions'
import AmountDisplay from '../../../components/AmountDisplay'
import { canFindReceived, contactTotals, readContactPayments, receivedLabels, sentLabels } from './contactPayments'

/** The labels a payment to them carries (kept for callers of the older name). */
export const paymentLabels = sentLabels

export default function ContactSheet({ contact, onClose, onPay, onRequest, onMessage, messagesReady = false }: {
  contact: Contact | null
  onClose: () => void
  onPay: (contact: Contact) => void
  onRequest: (contact: Contact) => void
  /** Opens their chat in Messages (people only). */
  onMessage?: (contact: Contact) => void
  /** Whether Messages is running (Message is off until it is). */
  messagesReady?: boolean
}) {
  const { t } = useTranslation()
  const { managers, adminOriginator } = useContext(WalletContext)
  const { save, remove } = useContacts()
  const requests = useRequestPermissions()
  const [masked] = useHideBalance()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ actions: WalletAction[]; loading: boolean; failed: boolean; total: number; capped: boolean }>({ actions: [], loading: true, failed: false, total: 0, capped: false })
  // Keep showing the contact while the sheet slides away.
  const [shown, setShown] = useState<Contact | null>(contact)
  useEffect(() => { if (contact) setShown(contact) }, [contact])
  useEffect(() => { setRenaming(false) }, [contact?.recipient])

  useEffect(() => {
    const wallet = managers.permissionsManager
    if (!contact || !wallet) return
    let alive = true
    setSent({ actions: [], loading: true, failed: false, total: 0, capped: false })
    readContactPayments(wallet, adminOriginator, [...sentLabels(contact), ...receivedLabels(contact)])
      .then(result => { if (alive) setSent({ ...result, loading: false, failed: false }) })
      .catch(() => { if (alive) setSent({ actions: [], loading: false, failed: true, total: 0, capped: false }) })
    return () => { alive = false }
  }, [contact?.recipient, managers.permissionsManager, adminOriginator]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    try { await work() } catch (error) { toast.error((error as Error)?.message || t('contacts_save_failed')) } finally { setBusy(false) }
  }
  const view = contact ?? shown
  if (!view) return null
  const label = contactLabel(view)
  const permission = permissionFor(requests.rows, view.recipient)
  const allowed = !!permission?.allowed
  const both = canFindReceived(view)
  const totals = contactTotals(sent.actions)
  const amount = (sats: number) => masked ? <Box component="span" role="img" aria-label={t('home_balance_hidden')}>•••</Box> : <AmountDisplay>{sats}</AmountDisplay>
  const rename = () => run(async () => { const next = cleanName(name); if (next !== view.name) await save({ ...view, name: next }); setRenaming(false) })
  const star = () => run(async () => { await save({ ...view, favourite: !view.favourite }) })
  const drop = () => run(async () => {
    await remove(view)
    onClose()
    toast.info(t('contacts_removed_toast', { name: label }), { action: { label: t('contacts_undo'), onClick: () => { void save(view).catch(error => toast.error((error as Error)?.message || t('contacts_save_failed'))) } } })
  })

  return <BottomSheet open={!!contact} onClose={onClose} busy={busy} width="sm" labelledBy="contact-sheet-name">
    <Stack alignItems="center" spacing={1} sx={{ pt: 2, textAlign: 'center' }}>
      <ContactAvatar contact={view} size={64} />
      {renaming
        ? <Box component="form" onSubmit={event => { event.preventDefault(); void rename() }} sx={{ display: 'flex', gap: 0.5, alignItems: 'center', width: '100%', maxWidth: 360 }}>
            <TextField size="small" label={t('contacts_name')} value={name} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(false) } }} autoFocus fullWidth disabled={busy} inputProps={{ maxLength: NAME_MAX }} />
            <IconButton type="submit" aria-label={t('contacts_rename_save')} disabled={busy}><CheckmarkIcon /></IconButton>
            <IconButton aria-label={t('contacts_rename_cancel')} onClick={() => setRenaming(false)} disabled={busy}><CloseIcon /></IconButton>
          </Box>
        : <Stack direction="row" alignItems="center" spacing={0.5}>
            <Typography id="contact-sheet-name" variant="h4" component="h2" sx={{ wordBreak: 'break-word' }}>{label}</Typography>
            <IconButton size="small" aria-label={t('contacts_rename', { name: label })} onClick={() => { setName(view.name); setRenaming(true) }} disabled={busy} sx={{ color: 'text.secondary' }}><PencilOutlineIcon fontSize="small" /></IconButton>
          </Stack>}
      {renaming && <Typography id="contact-sheet-name" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{label}</Typography>}
      <Typography variant="body2" color="text.secondary">
        {[view.kind === 'identity' ? t('contacts_kind_identity') : t('contacts_kind_address'), view.certifiedName && view.certifiedName !== view.name ? t('contacts_certified_as', { name: view.certifiedName }) : view.badgeLabel].filter(Boolean).join(' · ')}
      </Typography>
      {view.localOnly && <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.5, px: 1.5, py: 0.75, borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, maxWidth: 420 }}>
        <CloudOfflineOutlineIcon aria-hidden sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'left', textWrap: 'pretty' }}>{t('contacts_local_only_note')}</Typography>
      </Stack>}
    </Stack>

    <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 2.5 }}>
      <Button variant="contained" startIcon={<ArrowUpRightIcon />} onClick={() => { onClose(); onPay(view) }} sx={{ minWidth: 120 }}>{t('contacts_pay')}</Button>
      {view.kind === 'identity' && <Button variant="outlined" startIcon={<ArrowDownLeftIcon />} onClick={() => { onClose(); onRequest(view) }} sx={{ minWidth: 120 }}>{t('contacts_request')}</Button>}
      {view.kind === 'identity' && onMessage && <Tooltip title={messagesReady ? '' : t('contacts_message_unavailable')}>
        {/* A span so the tooltip still shows on the disabled button. */}
        <Box component="span" sx={{ display: 'inline-flex' }}>
          <Button variant="outlined" startIcon={<ChatbubbleOutlineIcon />} disabled={!messagesReady} onClick={() => { onClose(); onMessage(view) }} sx={{ minWidth: 120 }}
            aria-describedby={messagesReady ? undefined : 'contact-sheet-message-off'}>{t('contacts_message')}</Button>
          {!messagesReady && <Box component="span" id="contact-sheet-message-off" sx={visuallyHidden}>{t('contacts_message_unavailable')}</Box>}
        </Box>
      </Tooltip>}
      <Tooltip title={view.favourite ? t('contacts_unfavourite') : t('contacts_favourite')}>
        <IconButton aria-label={t('contacts_favourite')} aria-pressed={view.favourite} onClick={() => void star()} disabled={busy} sx={{ bgcolor: theme => theme.tokens.fillTertiary, color: view.favourite ? 'text.primary' : 'text.secondary', '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>
          {view.favourite ? <StarIcon /> : <StarOutlineIcon />}
        </IconButton>
      </Tooltip>
    </Stack>

    {/* The whole row copies; the key is cut in the middle so both ends can be checked. */}
    <ButtonBase onClick={() => void copyFromCommand(view.recipient, t)} aria-label={t(view.kind === 'identity' ? 'contacts_copy_key' : 'contacts_copy_address')}
      sx={{ mt: 3, width: '100%', display: 'flex', alignItems: 'center', gap: 1.5, px: 2, py: 1.5, borderRadius: 3, textAlign: 'left', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary">{t(view.kind === 'identity' ? 'contacts_kind_identity_key' : 'contacts_kind_address')}</Typography>
        <Typography variant="body2" title={view.recipient} sx={{ fontFamily: theme => theme.fonts.mono }}>{view.recipient.length > 30 ? `${view.recipient.slice(0, 14)}…${view.recipient.slice(-14)}` : view.recipient}</Typography>
      </Box>
      <CopyOutlineIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary' }} />
    </ButtonBase>

    {/* The workspaces and channels you share with them, as Messages knows them. */}
    {view.kind === 'identity' && <InCommon person={view.recipient} onNavigate={onClose} sx={{ mt: 3 }} />}

    {/* Whether they may send you payment requests (the message box's allow / block), for people only. */}
    {view.kind === 'identity' && requests.available && <Stack component="label" direction="row" alignItems="center" gap={2} sx={{ mt: 1.5, px: 2, py: 1.25, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, cursor: 'pointer' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="subtitle2">{t('contacts_allow_requests')}</Typography>
        <Typography variant="caption" color="text.secondary">{allowed ? t('contacts_allow_requests_on') : permission ? t('requests_status_blocked') : t('contacts_allow_requests_off')}</Typography>
      </Box>
      <Switch checked={allowed} disabled={busy || !requests.loaded} onChange={event => void run(async () => { await requests.set(view.recipient, event.target.checked); toast.success(t(event.target.checked ? 'requests_allowed_toast' : 'requests_blocked_toast', { name: label })) })} inputProps={{ 'aria-label': t('contacts_allow_requests') }} />
    </Stack>}

    <Typography component="h3" variant="subtitle2" sx={{ mt: 3, mb: 1 }}>{both ? t('actcon_payments') : t('contacts_payments_sent')}</Typography>
    {/* What the payments found add up to: sent and, for an address, received. Over the newest ones when there are more. */}
    {!sent.loading && !sent.failed && totals.payments > 0 && <Box sx={{ mb: 1 }}>
      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {t('actcon_total_sent')} {amount(totals.sent)}{both && <> · {t('actcon_total_received')} {amount(totals.received)}</>}
      </Typography>
      {sent.capped && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t('actcon_totals_last', { count: sent.actions.length, total: sent.total })}</Typography>}
    </Box>}
    {sent.failed
      ? <Typography variant="body2" color="text.secondary">{t('actcon_payments_failed')}</Typography>
      : !sent.loading && !sent.actions.length
      ? <Typography variant="body2" color="text.secondary">{both ? t('actcon_payments_none', { name: label }) : t('contacts_payments_none', { name: label })}</Typography>
      : <Box sx={{ mx: -3 }}><ActivityList actions={sent.actions} loading={sent.loading} skeletonRows={2} masked={masked} /></Box>}
    {/* A payment from a person doesn't record who sent it, so for people only what you sent can be shown. */}
    {!both && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, textWrap: 'pretty' }}>{t('actcon_received_unknown')}</Typography>}

    <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2} sx={{ mt: 3 }}>
      <Typography variant="caption" color="text.secondary" sx={{ textWrap: 'pretty' }}>{t(view.kind === 'identity' ? 'contacts_stored_wallet_short' : 'contacts_stored_device_short')}</Typography>
      <Button size="small" onClick={() => void drop()} disabled={busy} sx={{ color: theme => theme.tokens.error, flexShrink: 0 }}>{t('contacts_remove')}</Button>
    </Stack>
  </BottomSheet>
}
