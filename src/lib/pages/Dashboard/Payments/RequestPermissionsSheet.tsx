import { chosenName, personLabel } from '../../../components/sigil/identityDisplay'
/**
 * Who can send you payment requests: the people allowed or blocked, and a way to add someone. Opened
 * from the foot of Payments' Requests tab.
 *
 * Add someone the way New contact finds people: your contacts first, then a search of identity
 * certificates by name, or a pasted identity key. Each person can be switched between Allowed
 * and Blocked (the message box keeps one or the other; it has no "forget").
 */
import { useContext, useMemo, useState } from 'react'
import { Alert, Autocomplete, Avatar, Box, Button, CircularProgress, IconButton, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { useIdentitySearch } from '@bsv/identity-react'
import type { WalletInterface } from '@bsv/sdk'

import BottomSheet from '../../../components/BottomSheet'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { QrCodeOutlineIcon } from '../../../components/icons'
import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext'
import QrScanner from './QrScanner'
import { parsePaymentTarget } from './paymentProtocol'
import ContactAvatar from '../Contacts/ContactAvatar'
import { contactLabel, findContact, IDENTITY_KEY, matchesContact, sameRecipient, shortRecipient, sortContacts } from '../Contacts/contactsModel'
import { useContacts } from '../Contacts/useContacts'
import { useRequestPermissions } from './useRequestPermissions'
import SigilFace from '../../../components/sigil/SigilFace'

type Option = { identityKey: string; name: string; avatarURL?: string; note?: string }

export default function RequestPermissionsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { managers, adminOriginator, chain } = useContext(WalletContext)
  const wallet = managers.permissionsManager as WalletInterface | undefined
  const { contacts, identity } = useContacts()
  const { rows, anyone, loaded, error, set, setAnyone, reload } = useRequestPermissions()
  const search = useIdentitySearch({ wallet, originator: adminOriginator, onIdentitySelected: () => {} })
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [scan, setScan] = useState(false)

  const nameOf = (key: string) => { const contact = findContact(contacts, key); return contact ? contactLabel(contact) : '' }
  const options = useMemo<Option[]>(() => {
    const typed = text.trim()
    const people = sortContacts(contacts.filter(contact => contact.kind === 'identity' && (!typed || matchesContact(contact, typed)))).slice(0, 6)
      .map(contact => ({ identityKey: contact.recipient, name: contactLabel(contact), avatarURL: contact.avatarURL, note: t('contacts_badge') }))
    const found = search.identities.filter(option => !people.some(person => sameRecipient(person.identityKey, option.identityKey)))
      .map(option => ({ identityKey: option.identityKey.toLowerCase(), name: personLabel(option.identityKey, option.name), avatarURL: option.avatarURL, note: option.badgeLabel }))
    const pasted = IDENTITY_KEY.test(typed) && ![...people, ...found].some(option => sameRecipient(option.identityKey, typed)) ? [{ identityKey: typed.toLowerCase(), name: personLabel(typed, nameOf(typed)), note: t('contacts_kind_identity_key') }] : []
    return [...people, ...found, ...pasted].filter(option => !identity || !sameRecipient(option.identityKey, identity))
  }, [contacts, search.identities, text, identity, t]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = async (identityKey: string, allowed: boolean, name: string) => {
    setBusy(identityKey)
    try {
      await set(identityKey, allowed)
      toast.success(t(allowed ? 'requests_allowed_toast' : 'requests_blocked_toast', { name }))
    } catch (problem) { toast.error((problem as Error)?.message || t('requests_permission_failed')) } finally { setBusy('') }
  }
  const pick = (option: Option) => { setText(''); search.handleInputChange(null, '', 'clear'); void change(option.identityKey, !anyone, option.name) } // with anyone allowed, adding someone means blocking them
  const adoptScan = (value: string) => {
    setScan(false)
    try { const target = parsePaymentTarget(value, chain); if (target.kind === 'identity') pick({ identityKey: target.recipient.toLowerCase(), name: personLabel(target.recipient, nameOf(target.recipient)) }); else toast.error(t('requests_need_identity')) }
    catch (problem) { toast.error((problem as Error).message) }
  }

  const sorted = [...rows].sort((a, b) => Number(b.allowed) - Number(a.allowed) || (nameOf(a.identityKey) || 'zz').localeCompare(nameOf(b.identityKey) || 'zz'))
  return <>
    <BottomSheet open={open && !scan} onClose={onClose} width="sm" title={t('requests_who_title')} description={anyone ? t('requests_who_rule_anyone') : t('requests_who_rule')}>
      <Stack spacing={2.5}>
        {/* The box-wide default. Off: only people allowed below. On: anyone, except people blocked. */}
        <Stack component="label" direction="row" alignItems="center" gap={2} sx={{ px: 2, py: 1.25, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary, cursor: 'pointer' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2">{t('requests_anyone_title')}</Typography>
            <Typography variant="caption" color="text.secondary">{anyone ? t('requests_anyone_on') : t('requests_anyone_off')}</Typography>
          </Box>
          <Switch checked={anyone} disabled={!loaded || busy === 'anyone'} inputProps={{ 'aria-label': t('requests_anyone_title') }}
            onChange={event => { const next = event.target.checked; setBusy('anyone'); void setAnyone(next).then(() => toast.success(t(next ? 'requests_anyone_on_toast' : 'requests_anyone_off_toast'))).catch(problem => toast.error((problem as Error)?.message || t('requests_permission_failed'))).finally(() => setBusy('')) }} />
        </Stack>
        <Autocomplete freeSolo options={options} loading={search.isLoading} inputValue={text} value={null} filterOptions={list => list} openOnFocus
          getOptionLabel={(option: any) => typeof option === 'string' ? option : option.name}
          onInputChange={(_, value, reason) => { if (reason !== 'input' && reason !== 'clear') return; setText(value); const query = chosenName(value); search.handleInputChange(null, query && !IDENTITY_KEY.test(query) ? query : '', query ? 'input' : 'clear') }}
          onChange={(_, value) => { if (value && typeof value !== 'string') pick(value) }}
          noOptionsText={t('requests_add_none')}
          renderOption={(props, option) => <li {...props} key={option.identityKey}>
            <Box sx={{ mr: 1.5, display: 'flex' }}><SigilFace recipient={option.identityKey} kind={'identity'} photo={option.avatarURL || undefined} size={32} /></Box>
            <Box sx={{ minWidth: 0 }}><Typography variant="subtitle2" noWrap>{option.name}</Typography><Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{[option.note, shortRecipient(option.identityKey)].filter(Boolean).join(' · ')}</Typography></Box>
          </li>}
          renderInput={params => <TextField {...params} label={anyone ? t('requests_block_label') : t('requests_add_label')}
            InputProps={{ ...params.InputProps, endAdornment: <>{search.isLoading && <CircularProgress size={18} aria-label={t('a11y_pay_searching_people')} />}{params.InputProps.endAdornment}<IconButton aria-label={t('contacts_scan')} title={t('contacts_scan')} sx={{ mr: .5 }} onClick={() => setScan(true)}><QrCodeOutlineIcon /></IconButton></> }} />} />

        {error && <Alert severity="error" action={<Button color="inherit" size="small" onClick={() => void reload()}>{t('try_again')}</Button>}>{t('requests_load_failed')}</Alert>}
        {!loaded ? <SkeletonRegion label={t('requests_loading')}><SkeletonList count={3} trailing divided={false} /></SkeletonRegion>
          : !sorted.length ? <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 2, textWrap: 'balance' }}>{anyone ? t('requests_who_empty_anyone') : t('requests_who_empty')}</Typography>
          : <Box component="ul" aria-label={t('requests_who_title')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>{sorted.map(row => {
            const contact = findContact(contacts, row.identityKey)
            const name = contact ? contactLabel(contact) : personLabel(row.identityKey)
            return <Stack component="li" key={row.identityKey} direction="row" alignItems="center" gap={1.5} sx={{ px: 1, py: 1, borderRadius: 2, '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
              <ContactAvatar contact={contact ?? { name: '', recipient: row.identityKey, kind: 'identity' }} size={36} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle2" noWrap>{name}</Typography>
                <Typography variant="caption" noWrap sx={{ display: 'block', color: theme => row.allowed ? theme.palette.text.secondary : theme.tokens.error }}>{row.allowed ? t('requests_status_allowed') : t('requests_status_blocked')}{contact ? ` · ${shortRecipient(row.identityKey)}` : ''}</Typography>
              </Box>
              <Tooltip title={row.allowed ? t('requests_block_hint') : t('requests_allow_hint')}>
                <span><Button size="small" disabled={busy === row.identityKey} onClick={() => void change(row.identityKey, !row.allowed, name)}
                  sx={{ borderRadius: 999, px: 1.5, color: row.allowed ? (theme => theme.tokens.error) : 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>
                  {row.allowed ? t('requests_block') : t('requests_allow')}
                </Button></span>
              </Tooltip>
            </Stack>
          })}</Box>}
      </Stack>
    </BottomSheet>
    <QrScanner open={scan} onClose={() => setScan(false)} onRead={adoptScan} title={t('contacts_scan')} description={t('requests_scan_hint')} />
  </>
}
