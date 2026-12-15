/**
 * Add a contact: find a person by name (their identity certificates), or paste or scan their
 * identity key, payment link or BSV address, then name them. Opened empty from Contacts, or
 * filled in from a payment ("Save to contacts") or a suggestion.
 *
 * A person is saved in the wallet (so it's on the wallet's other devices, at a tiny network fee);
 * an address only on this computer. The sheet says which before saving. Someone already saved is
 * pointed to instead of saved twice, and the wallet's own identity is refused.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Autocomplete, Avatar, Box, Button, CircularProgress, IconButton, Stack, TextField, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useIdentitySearch } from '@bsv/identity-react'
import type { DisplayableIdentity, WalletInterface } from '@bsv/sdk'

import BottomSheet from '../../../components/BottomSheet'
import { QrCodeOutlineIcon } from '../../../components/icons'
import { toast } from '../../../utils/toast'
import { identityName } from '../../../utils/identityNames'
import { WalletContext } from '../../../WalletContext'
import QrScanner from '../Payments/QrScanner'
import { isFaceToFaceCode, parsePaymentTarget } from '../Payments/paymentProtocol'
import ContactAvatar from './ContactAvatar'
import { cleanName, contactLabel, findContact, NAME_MAX, sameRecipient, shortRecipient, type Contact, type ContactKind, type ContactSource } from './contactsModel'
import { useContacts } from './useContacts'
import SigilFace from '../../../components/sigil/SigilFace'
import { plainWalletError } from '../../../utils/walletErrors'

interface Picked { recipient: string; kind: ContactKind; certifiedName?: string; avatarURL?: string; badgeLabel?: string }

const CODE_LIKE = /^[a-z][a-z0-9+.-]*:/i
const KEY_LIKE = /^(0[23][a-f0-9]{10,}|[1mn][1-9A-HJ-NP-Za-km-z]{24,})$/i

export interface AddContactInitial { recipient: string; name?: string; source: ContactSource }

export default function AddContactSheet({ open, onClose, initial, onOpenContact }: {
  open: boolean
  onClose: () => void
  /** fill in someone to save (from a payment or a suggestion) */
  initial?: AddContactInitial | null
  /** "Open" on the note that they are already saved */
  onOpenContact?: (contact: Contact) => void
}) {
  const { t } = useTranslation()
  const { managers, adminOriginator, chain } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const { contacts, identity, save } = useContacts()
  const [who, setWho] = useState('')
  const [picked, setPicked] = useState<Picked | null>(null)
  const [name, setName] = useState('')
  /** The name was typed (or given): a certified name found later doesn't replace it. */
  const nameTouched = useRef(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [scan, setScan] = useState(false)
  const [source, setSource] = useState<ContactSource>('manual')
  const search = useIdentitySearch({ wallet, originator: adminOriginator, onIdentitySelected: () => {} })

  /** Take a typed, pasted or scanned value; true when it was a key, address or payment code. */
  const adopt = (value: string, from: ContactSource): boolean => {
    try {
      const target = parsePaymentTarget(value.trim(), chain)
      const next: Picked = { recipient: target.kind === 'identity' ? target.recipient.toLowerCase() : target.recipient, kind: target.kind }
      setPicked(next); setSource(from); setError('')
      if (isFaceToFaceCode(value)) setWho(shortRecipient(next.recipient))
      // A person's certified name, to offer as their name and to check against before paying.
      if (next.kind === 'identity') void identityName(wallet, adminOriginator, next.recipient).then(found => {
        if (!found) return
        setPicked(current => current && sameRecipient(current.recipient, next.recipient) ? { ...current, certifiedName: found } : current)
        if (!nameTouched.current) setName(found)
      })
      return true
    } catch (problem) {
      if (CODE_LIKE.test(value) || KEY_LIKE.test(value.trim())) setError((problem as Error).message)
      return false
    }
  }

  useEffect(() => {
    if (!open) return
    setError(''); setSaving(false); nameTouched.current = !!initial?.name; setName(initial?.name ?? ''); setPicked(null)
    setWho(initial?.recipient ?? ''); setSource(initial?.source ?? 'manual')
    search.handleInputChange(null, '', 'clear')
    if (initial?.recipient) adopt(initial.recipient, initial.source)
  }, [open, initial?.recipient]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeWho = (_event: unknown, value: string, reason: string) => {
    if (reason === 'clear') { setWho(''); setPicked(null); setError(''); search.handleInputChange(null, '', 'clear'); return }
    if (reason !== 'input') return
    setWho(value); setPicked(null); setError('')
    if (adopt(value, 'manual')) { search.handleInputChange(null, '', 'clear'); return }
    search.handleInputChange(null, CODE_LIKE.test(value) ? '' : value, CODE_LIKE.test(value) ? 'clear' : 'input')
  }
  const choose = (option: DisplayableIdentity) => {
    setPicked({ recipient: option.identityKey.toLowerCase(), kind: 'identity', certifiedName: option.name || undefined, avatarURL: option.avatarURL || undefined, badgeLabel: option.badgeLabel || undefined })
    setWho(option.name || shortRecipient(option.identityKey)); setSource('search'); setError('')
    if (!nameTouched.current && option.name) setName(option.name)
  }

  const existing = picked ? findContact(contacts, picked.recipient) : undefined
  const own = !!picked && !!identity && sameRecipient(picked.recipient, identity)
  const options = useMemo(() => search.identities.filter(option => !identity || !sameRecipient(option.identityKey, identity)), [search.identities, identity])

  const submit = async () => {
    if (!picked || existing || own || saving) return
    const contact: Contact = { kind: picked.kind, recipient: picked.recipient, name: cleanName(name), favourite: false, source, addedAt: Date.now(), ...(picked.certifiedName ? { certifiedName: picked.certifiedName } : {}), ...(picked.avatarURL ? { avatarURL: picked.avatarURL } : {}), ...(picked.badgeLabel ? { badgeLabel: picked.badgeLabel } : {}) }
    setSaving(true); setError('')
    try {
      const where = await save(contact)
      // Not enough money for the save: kept on this device, and said so.
      if (where === 'local') toast.info(t('contacts_saved_local_toast', { name: contactLabel(contact) }))
      else toast.success(t('contacts_saved_toast', { name: contactLabel(contact) }))
      onClose()
    } catch (problem) {
      // Saving costs a tiny transaction: an empty wallet can't, and the wallet's own words for that are no help.
      setError(plainWalletError((problem as Error)?.message || '', t) || t('contacts_save_failed'))
    } finally { setSaving(false) }
  }

  return <>
    <BottomSheet open={open && !scan} onClose={onClose} busy={saving} width="xs" title={cleanName(name) ? t('contacts_save_title', { name: cleanName(name) }) : t('contacts_add_title')} /* names who is being saved once they have a name */
      actions={<Button size="large" variant="contained" fullWidth disabled={!picked || !!existing || own || saving} onClick={() => void submit()}>{saving ? t('contacts_saving') : t('contacts_save')}</Button>}>
      <Box component="form" onSubmit={event => { event.preventDefault(); void submit() }}>
        <Stack spacing={2}>
          <Autocomplete freeSolo sx={{ '& .MuiAutocomplete-clearIndicator': { visibility: 'visible' } }} /* clear stays visible while there's text, not only on hover */ options={options} loading={search.isLoading} inputValue={who} value={null} filterOptions={list => list}
            getOptionLabel={(option: any) => typeof option === 'string' ? option : option.name || shortRecipient(option.identityKey)}
            onInputChange={changeWho} onChange={(_, value) => { if (value && typeof value !== 'string') choose(value) }}
            noOptionsText={t('contacts_add_no_people')}
            renderOption={(props, option) => <li {...props} key={option.identityKey}>
              <Box sx={{ mr: 1.5, display: 'flex' }}><SigilFace recipient={option.identityKey} kind={'identity'} photo={option.avatarURL || undefined} size={34} /></Box>
              <Box><Typography variant="subtitle2">{option.name || shortRecipient(option.identityKey)}</Typography><Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{[option.badgeLabel, shortRecipient(option.identityKey)].filter(Boolean).join(' · ')}</Typography></Box>
            </li>}
            renderInput={params => <TextField {...params} autoFocus={!initial} label={t('contacts_add_who')}
              error={!!error} helperText={error || undefined}
              InputProps={{ ...params.InputProps, endAdornment: <>{search.isLoading && <CircularProgress size={18} aria-label={t('a11y_pay_searching_people')} />}{params.InputProps.endAdornment}<IconButton aria-label={t('contacts_scan')} title={t('contacts_scan')} sx={{ mr: .5 }} onClick={() => setScan(true)}><QrCodeOutlineIcon /></IconButton></> }} />} />
          <TextField label={t('contacts_name_field')} value={name} onChange={event => { setName(event.target.value); nameTouched.current = true }} inputProps={{ maxLength: NAME_MAX }} autoFocus={!!initial}  />
          {existing && <Alert severity="info" action={onOpenContact && <Button color="inherit" size="small" onClick={() => { onClose(); onOpenContact(existing) }}>{t('contacts_open')}</Button>}>{t('contacts_already_saved', { name: contactLabel(existing) })}</Alert>}
          {own && <Alert severity="warning">{t('contacts_own_identity')}</Alert>}
          {picked && !existing && !own && <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 0.5 }}>
            <ContactAvatar contact={{ name: cleanName(name), recipient: picked.recipient, kind: picked.kind, avatarURL: picked.avatarURL }} size={32} />
            {/* What was picked (the field may show a name), and where it will be kept. */}
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" sx={{ display: 'block', fontFamily: theme => theme.fonts.mono }}>{shortRecipient(picked.recipient)}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap title={t(picked.kind === 'identity' ? 'contacts_stored_wallet' : 'contacts_stored_device')} sx={{ display: 'block' }}>{t(picked.kind === 'identity' ? 'contacts_stored_wallet_line' : 'contacts_stored_device_line')}</Typography>
            </Box>
          </Stack>}
        </Stack>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </Box>
    </BottomSheet>
    <QrScanner open={scan} onClose={() => setScan(false)} onRead={value => { setScan(false); setWho(value); adopt(value, 'scan') }} title={t('contacts_scan')} description={t('contacts_scan_hint')} />
  </>
}
