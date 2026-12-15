/**
 * Contacts: the people and addresses this wallet pays.
 *
 * Ordered by what people come here for:
 *   most often   find someone and pay them (search, a click, Pay), favourites first
 *   now and then save someone just paid (suggestions), rename, star
 *   rarely       copy a key, see what was sent to them, remove
 *
 * People are saved in the wallet, addresses on this computer (contactsModel.ts). Pay, Request and
 * the row's Pay button only fill in the Payments form: every payment is still reviewed. Message
 * (people only) opens their chat in Messages, starting one if there isn't one yet.
 *
 * The header's ⋯ menu (and ⌘K) exports every contact to a CSV file through the Save dialog, and
 * imports one (contactsCsv.ts): a preview says what will be added and what it costs first.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import { Alert, Box, Button, IconButton, InputAdornment, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography } from '@mui/material'
import { alpha } from '@mui/material/styles'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../../WalletContext'
import { UserContext } from '../../../UserContext'
import { pillTabs } from '../../../components/pillTabs'
import { EmptyState } from '../../../components/art/EmptyState'
import { ContactsArt } from '../../../components/art/ContactsArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { SkeletonList, SkeletonRegion } from '../../../components/Skeleton'
import { ChatbubbleOutlineIcon, CloudUploadOutlineIcon, CopyOutlineIcon, DownloadOutlineIcon, EllipsisHorizontalIcon, PersonAddOutlineIcon, SearchIcon, StarIcon, StarOutlineIcon, TrashOutlineIcon } from '../../../components/icons'
import { ArrowUpRightIcon, ArrowDownLeftIcon } from '../../../components/icons/moneyArrows'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { toast } from '../../../utils/toast'
import { ROVING_LIST_SX, ROVING_ROW_SX, useRovingList } from '../useRovingList'
import { expandingSearchSx, useSearchField } from '../useSearchField'
import { RowMenu, useRowMenu } from '../RowMenu'
import { readChoice, writeChoice } from '../viewState'
import { readRecents, recentsStorageKey, subscribeRecents, type RecentRecipient } from '../Payments/recentRecipients'
import AddContactSheet, { type AddContactInitial } from './AddContactSheet'
import ContactAvatar from './ContactAvatar'
import ContactSheet from './ContactSheet'
import { contactLabel, matchesContact, shortRecipient, sortContacts, suggestedPeople, type Contact } from './contactsModel'
import { useContacts } from './useContacts'
import ImportContactsSheet from './ImportContactsSheet'
import { CONTACTS_CSV_MAX_BYTES, contactsCsv, contactsCsvFileName, planContactsImport, type ContactsCsvWords, type ImportPlan, type RecipientCheck } from './contactsCsv'
import { parsePaymentTarget } from '../Payments/paymentProtocol'
import { useMessagesReady, useMessageContact } from './useMessageContact'

type ContactsTab = 'all' | 'favourites'
const TAB_KEY = 'view.contacts.tab'

/** Where Pay and Request lead: the Payments form, filled in. */
export const payPath = (contact: Pick<Contact, 'recipient'>) => `/dashboard/payments?tab=send&to=${encodeURIComponent(contact.recipient)}`
export const requestPath = (contact: Pick<Contact, 'recipient'>) => `/dashboard/payments?tab=receive&from=${encodeURIComponent(contact.recipient)}`

export default function Contacts() {
  const { t, i18n } = useTranslation()
  const history = useHistory(), location = useLocation()
  const { chain } = useContext(WalletContext)
  const { contacts, loaded, error, identity, save, remove, reload } = useContacts()
  const [tab, setTabState] = useState<ContactsTab>(() => readChoice(TAB_KEY, ['all', 'favourites'] as const, 'all'))
  const setTab = (next: ContactsTab) => { setTabState(next); writeChoice(TAB_KEY, next) }
  const [search, setSearch] = useState('')
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: () => roving.focusActive() })
  const [adding, setAdding] = useState<AddContactInitial | null | false>(false)
  const [open, setOpen] = useState<Contact | null>(null)
  const menu = useRowMenu<Contact>()
  const { onDownloadFile } = useContext(UserContext)
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const [exporting, setExporting] = useState(false)
  const csvWords = (): ContactsCsvWords => ({
    headers: [t('actcon_csv_name'), t('actcon_csv_recipient'), t('actcon_csv_kind'), t('actcon_csv_favourite'), t('actcon_csv_added')],
    kinds: { identity: t('contacts_kind_identity'), address: t('contacts_kind_address') },
    yes: t('actcon_csv_yes'),
    no: t('actcon_csv_no'),
  })
  /** Every contact (people and addresses, sorted as the list is) to a CSV file, through the Save dialog. */
  const exportCsv = async () => {
    if (exporting) return
    if (!contacts.length) { toast.info(t('actcon_export_nothing')); return }
    setExporting(true)
    try {
      const csv = contactsCsv(sortContacts(contacts, i18n.language), csvWords())
      await onDownloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), contactsCsvFileName(chain, new Date()))
    } catch { toast.error(t('actcon_export_failed')) } finally { setExporting(false) }
  }
  /** A plain identity key or an address valid on this network, as the Add contact sheet takes them. */
  const checkRecipient: RecipientCheck = value => {
    const text = value.trim()
    if (!/^(0[23][0-9a-f]{64}|[1mn][1-9A-HJ-NP-Za-km-z]{24,40})$/i.test(text)) return null
    try { const target = parsePaymentTarget(text, chain); return { kind: target.kind === 'identity' ? 'identity' : 'address', recipient: target.recipient } } catch { return null }
  }
  const chooseFile = () => { if (fileInput.current) { fileInput.current.value = ''; fileInput.current.click() } }
  const readFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > CONTACTS_CSV_MAX_BYTES) { toast.error(t('actcon_import_too_big')); return }
    if (!loaded) { toast.error(t('actcon_import_not_ready')); return }
    try {
      const text = await file.text()
      setImportPlan(planContactsImport(text, contacts, checkRecipient, identity, csvWords()))
    } catch { toast.error(t('actcon_import_read_failed')) }
  }

  // "New contact" from elsewhere (⌘K, a payment's toast) arrives as ?add=<recipient>&name=…
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (!params.has('add')) return
    setAdding({ recipient: params.get('add') || '', name: params.get('name') || undefined, source: params.get('add') ? 'pay' : 'manual' })
    history.replace({ pathname: location.pathname, search: '' })
  }, [location.search]) // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘K: ?search=<words> fills the search; ?open=<recipient> opens that contact once the list has loaded.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.has('add')) return
    const query = params.get('search'), recipient = params.get('open')
    if (query === null && recipient === null) return
    if (recipient !== null && !loaded) return
    if (query !== null) setSearch(query)
    if (recipient) {
      const found = contacts.find(contact => contact.recipient.toLowerCase() === recipient.toLowerCase())
      if (found) setOpen(found)
    }
    history.replace({ pathname: location.pathname, search: '' })
  }, [location.search, loaded]) // eslint-disable-line react-hooks/exhaustive-deps

  // People paid from this device who aren't saved yet.
  const recentsKey = identity ? recentsStorageKey(identity, chain) : ''
  const [recents, setRecents] = useState<RecentRecipient[]>([])
  useEffect(() => { if (!recentsKey) return; setRecents(readRecents(recentsKey)); return subscribeRecents(key => { if (key === recentsKey) setRecents(readRecents(recentsKey)) }) }, [recentsKey])
  const suggestions = useMemo(() => suggestedPeople(recents, contacts, identity), [recents, contacts, identity])

  const favourites = contacts.filter(contact => contact.favourite)
  const shown = useMemo(() => sortContacts((tab === 'favourites' ? favourites : contacts).filter(contact => matchesContact(contact, search)), i18n.language), [contacts, favourites, tab, search, i18n.language]) // eslint-disable-line react-hooks/exhaustive-deps
  const roving = useRovingList(shown.length)
  // An open contact follows its saved changes (rename, star).
  const current = open ? contacts.find(contact => contact.recipient === open.recipient) ?? open : null

  const pay = (contact: Contact) => history.push(payPath(contact))
  const request = (contact: Contact) => history.push(requestPath(contact))
  const messagesReady = useMessagesReady()
  const message = useMessageContact()
  const star = (contact: Contact) => void save({ ...contact, favourite: !contact.favourite }).catch(problem => toast.error((problem as Error)?.message || t('contacts_save_failed')))
  const drop = (contact: Contact) => void remove(contact).then(() => toast.info(t('contacts_removed_toast', { name: contactLabel(contact) }), { action: { label: t('contacts_undo'), onClick: () => { void save(contact).catch(problem => toast.error((problem as Error)?.message || t('contacts_save_failed'))) } } })).catch(problem => toast.error((problem as Error)?.message || t('contacts_save_failed')))

  usePageCommands('contacts', [
    { id: 'contacts.add', title: t('contacts_add_title'), section: 'page', icon: PersonAddOutlineIcon, keywords: ['new', 'save', 'person', 'address book'], perform: () => setAdding(null) },
    { id: 'contacts.search', title: t('contacts_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find'], perform: () => { searchField.inputRef.current?.focus() } },
    ...favourites.slice(0, 5).map(contact => ({ id: `contacts.pay.${contact.recipient}`, title: t('contacts_pay_name', { name: contactLabel(contact) }), section: 'page', icon: ArrowUpRightIcon, keywords: ['send', 'pay', contact.name], perform: () => pay(contact) } satisfies Command)),
    ...(contacts.length ? [{ id: 'contacts.export-csv', title: t('actcon_cmd_export'), section: 'page', icon: DownloadOutlineIcon, keywords: ['csv', 'export', 'download', 'save', 'spreadsheet', 'backup'], perform: () => void exportCsv() } satisfies Command] : []),
    ...(loaded ? [{ id: 'contacts.import-csv', title: t('actcon_cmd_import'), section: 'page', icon: CloudUploadOutlineIcon, keywords: ['csv', 'import', 'upload', 'file', 'spreadsheet', 'restore'], perform: chooseFile } satisfies Command] : []),
  ], [t, favourites.map(contact => contact.recipient + contact.name).join(), contacts, loaded, exporting, identity, chain])

  const count = (n: number) => <Box component="span" sx={{ marginInlineStart: 0.75, fontVariantNumeric: 'tabular-nums', color: 'text.secondary', fontWeight: 500 }}>{n}</Box>
  const announcement = search.trim() && loaded ? t('contacts_results', { count: shown.length }) : ''

  return <Box sx={{ maxWidth: 880 }}>
    <Stack direction="row" alignItems="flex-start" gap={2} sx={{ mb: 3 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="h1">{t('contacts_title')}</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>{t('contacts_subtitle')}</Typography>
      </Box>
      {/* Add, then the ellipsis menu, the same height side by side. */}
      <Stack direction="row" alignItems="stretch" gap={1} sx={{ flexShrink: 0, mt: 1 }}>
        <Button variant="contained" startIcon={<PersonAddOutlineIcon />} onClick={() => setAdding(null)}>{t('contacts_add')}</Button>
        <Tooltip title={t('actcon_more_actions')}>
          <IconButton aria-label={t('actcon_more_actions')} aria-haspopup="menu" aria-expanded={moreAnchor ? true : undefined} aria-controls={moreAnchor ? 'contacts-more-menu' : undefined} onClick={event => setMoreAnchor(event.currentTarget)}
            sx={{ height: 'auto', aspectRatio: '1', color: 'text.secondary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>
            <EllipsisHorizontalIcon />
          </IconButton>
        </Tooltip>
      </Stack>
    </Stack>
    <Menu id="contacts-more-menu" anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
      <MenuItem disabled={!contacts.length || exporting} onClick={() => { setMoreAnchor(null); void exportCsv() }}>
        <ListItemIcon><DownloadOutlineIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('actcon_export')} secondary={t('actcon_export_hint')} />
      </MenuItem>
      <MenuItem disabled={!loaded} onClick={() => { setMoreAnchor(null); chooseFile() }}>
        <ListItemIcon><CloudUploadOutlineIcon fontSize="small" /></ListItemIcon>
        <ListItemText primary={t('actcon_import')} secondary={t('actcon_import_hint')} />
      </MenuItem>
    </Menu>
    {/* The file picker Import opens: CSV only, read on this computer. */}
    <input ref={fileInput} type="file" accept=".csv,text/csv,text/plain" hidden aria-hidden="true" tabIndex={-1} onChange={event => void readFile(event.target.files?.[0])} />

    {error && <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => void reload()}>{t('try_again')}</Button>}>{t('contacts_load_failed')}</Alert>}

    {(contacts.length > 0 || !loaded) && <Stack direction="row" flexWrap="wrap" alignItems="center" columnGap={2} rowGap={1.5} sx={{ mb: 2 }}>
      <Tabs value={tab} onChange={(_, next: ContactsTab) => setTab(next)} aria-label={t('contacts_title')} sx={theme => pillTabs(theme)}>
        <Tab value="all" id="contacts-tab-all" aria-controls="contacts-panel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('contacts_tab_all')}{count(contacts.length)}</Box>} />
        <Tab value="favourites" id="contacts-tab-favourites" aria-controls="contacts-panel" label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center' }}>{t('contacts_tab_favourites')}{count(favourites.length)}</Box>} />
      </Tabs>
      <TextField size="small" type="search" placeholder={t('contacts_search')} value={search} onChange={event => setSearch(event.target.value)} inputRef={searchField.inputRef} inputProps={{ ...searchField.inputProps, 'aria-label': t('contacts_search') }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" aria-hidden="true" /></InputAdornment>, endAdornment: searchField.endAdornment }} sx={expandingSearchSx(280)} />
    </Stack>}
    <Box role="status" sx={visuallyHidden}>{announcement}</Box>

    <Paper id="contacts-panel" role={contacts.length ? 'tabpanel' : undefined} aria-labelledby={contacts.length ? `contacts-tab-${tab}` : undefined} sx={{ borderRadius: 4, overflow: 'hidden' }}>
      {!loaded ? <SkeletonRegion label={t('contacts_loading')}><SkeletonList count={4} /></SkeletonRegion>
        : !contacts.length ? <EmptyState art={<ContactsArt />} headingComponent="h2" title={t('contacts_empty_title')} body={t('contacts_empty_body')} action={{ label: t('contacts_add'), onClick: () => setAdding(null) }} />
        : !shown.length && search.trim() ? <Box role="status"><EmptyState art={<NoMatchArt />} headingComponent="h2" title={t('contacts_no_match')} body={t('contacts_no_match_body')} action={{ label: t('contacts_add_named', { name: search.trim() }), onClick: () => setAdding({ recipient: search.trim(), source: 'manual' }) }} /></Box>
        : !shown.length ? <EmptyState compact headingComponent="h2" art={<ContactsArt scale={0.8} />} title={t('contacts_no_favourites')} body={t('contacts_no_favourites_body')} />
        : <Box {...roving.containerProps} sx={ROVING_LIST_SX}>{shown.map((contact, index) => {
          const label = contactLabel(contact)
          return <Box key={contact.recipient} sx={{ position: 'relative', '&:hover .row-actions, &:focus-within .row-actions': { opacity: 1 } }}>
            <Box component="button" type="button" onClick={() => setOpen(contact)} {...menu.rowProps(contact)} {...roving.itemProps(index)}
              sx={{ width: '100%', display: 'flex', alignItems: 'center', gap: 2, textAlign: 'left', px: 2, py: 1.5, pr: 22, border: 0, bgcolor: 'transparent', color: 'text.primary', font: 'inherit', cursor: 'pointer', '&:active': { bgcolor: theme => alpha(theme.palette.text.primary, 0.08) }, ...ROVING_ROW_SX }}>
              <ContactAvatar contact={contact} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="subtitle2" noWrap>{label}</Typography>
                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', mt: 0.25 }}>
                  {[contact.localOnly ? t('contacts_local_only') : '', contact.badgeLabel, contact.kind === 'address' ? t('contacts_kind_address') : '', contact.name ? shortRecipient(contact.recipient) : ''].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
            </Box>
            {/* Star and Pay at the row's end: the star always shows when on, otherwise on hover or focus. */}
            <Stack direction="row" alignItems="center" spacing={0.5} sx={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)' }}>
              <Tooltip title={contact.favourite ? t('contacts_unfavourite') : t('contacts_favourite')}>
                <IconButton size="small" aria-label={t('contacts_favourite_name', { name: label })} aria-pressed={contact.favourite} onClick={() => star(contact)}
                  className={contact.favourite ? undefined : 'row-actions'} sx={{ color: contact.favourite ? 'text.primary' : 'text.secondary', opacity: contact.favourite ? 1 : 0, '&:focus-visible': { opacity: 1 }, '@media (hover: none)': { opacity: 1 } }}>
                  {contact.favourite ? <StarIcon fontSize="small" /> : <StarOutlineIcon fontSize="small" />}
                </IconButton>
              </Tooltip>
              <Button size="small" startIcon={<ArrowUpRightIcon />} aria-label={t('contacts_pay_name', { name: label })} onClick={() => pay(contact)}
                sx={{ borderRadius: 999, px: 1.5, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>{t('contacts_pay')}</Button>
            </Stack>
          </Box>
        })}</Box>}
    </Paper>

    {/* People paid from this device who aren't saved yet: one click to save them. */}
    {loaded && suggestions.length > 0 && !search.trim() && <Box component="section" aria-labelledby="contacts-suggested-title" sx={{ mt: 4 }}>
      <Typography id="contacts-suggested-title" variant="subtitle2" component="h2" sx={{ mb: 0.25 }}>{t('contacts_suggested_title')}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>{t('contacts_suggested_hint')}</Typography>
      <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>{suggestions.map(row => {
          const label = row.name || shortRecipient(row.recipient)
          return <Stack component="li" key={row.recipient} direction="row" alignItems="center" gap={2} sx={{ px: 2, py: 1.25 }}>
            <ContactAvatar contact={{ name: row.name, recipient: row.recipient, kind: row.kind }} size={36} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600} noWrap>{label}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{row.kind === 'address' ? t('contacts_kind_address') : t('contacts_kind_identity')}{row.name ? ` · ${shortRecipient(row.recipient)}` : ''}</Typography>
            </Box>
            <Button size="small" startIcon={<PersonAddOutlineIcon />} aria-label={t('contacts_save_name', { name: label })} onClick={() => setAdding({ recipient: row.recipient, name: row.name || undefined, source: 'suggested' })}
              sx={{ borderRadius: 999, px: 1.5, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>{t('contacts_save')}</Button>
          </Stack>
        })}</Box>
      </Paper>
    </Box>}

    <AddContactSheet open={adding !== false} initial={adding || null} onClose={() => setAdding(false)} onOpenContact={setOpen} />
    <ContactSheet contact={current} onClose={() => setOpen(null)} onPay={pay} onRequest={request} onMessage={contact => void message(contact)} messagesReady={messagesReady} />
    <ImportContactsSheet plan={importPlan} onClose={() => setImportPlan(null)} onChooseAnother={() => { setImportPlan(null); chooseFile() }} />
    <RowMenu menu={menu} label={menu.opened ? contactLabel(menu.opened.item) : ''} items={contact => [
      { label: t('contacts_pay'), icon: <ArrowUpRightIcon fontSize="small" />, onClick: () => pay(contact) },
      ...(contact.kind === 'identity' ? [{ label: t('contacts_request'), icon: <ArrowDownLeftIcon fontSize="small" />, onClick: () => request(contact) }] : []),
      ...(contact.kind === 'identity' && messagesReady ? [{ label: t('contacts_message'), icon: <ChatbubbleOutlineIcon fontSize="small" />, onClick: () => void message(contact) }] : []),
      { label: contact.favourite ? t('contacts_unfavourite') : t('contacts_favourite'), icon: contact.favourite ? <StarIcon fontSize="small" /> : <StarOutlineIcon fontSize="small" />, onClick: () => star(contact) },
      { label: t(contact.kind === 'identity' ? 'contacts_copy_key' : 'contacts_copy_address'), icon: <CopyOutlineIcon fontSize="small" />, copy: () => contact.recipient },
      { label: t('contacts_remove'), icon: <TrashOutlineIcon fontSize="small" />, onClick: () => drop(contact) },
    ]} />
  </Box>
}
