/**
 * Who someone is, wherever Messages shows a person:
 *
 * - `PersonLabel`: their name, in the secondary text colour when it's a generated name (made from
 *   their identifier, names.ts), so a name nobody gave reads as quieter than one somebody did.
 *   Never coloured by their hue, and never with anything that looks like a certified badge.
 * - `PersonTrigger`: around a name or face. Hovering shows the name, where it came from and the
 *   identifier; clicking opens a small popover with the same, Copy identifier, and "Name this
 *   person" (or "Rename" for a contact).
 * - "Name this person": a sheet with a Name field (filled in with their certified or chosen name,
 *   if any, unless it's shown as a look-alike) whose Save adds or updates their contact, so the name wins everywhere in the app.
 *   Contacts keeps the certificate's photo for a person, and no photo of your own, so there's no
 *   photo here.
 * - `NotContactBar`: the quiet "Not in your contacts" bar under a one-to-one chat's header.
 *
 * `PersonCardProvider` (on the Messages page) holds the popover and the sheet, so a long list of
 * messages doesn't make one of each per row.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Box, Button, IconButton, Popover, Stack, TextField, Tooltip, Typography, useTheme, type TypographyProps } from '@mui/material'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { CopyOutlineIcon, PencilOutlineIcon, PersonAddOutlineIcon } from '../../../components/icons'
import { counterpartyHue, sigilPalette } from '../../../components/sigil/sigilModel'
import { getMessenger } from '../../../services/messaging/messagingStore'
import { toast, toastCopied } from '../../../utils/toast'
import { plainWalletError } from '../../../utils/walletErrors'
import { cleanName, contactLabel, findContact, NAME_MAX, type Contact } from '../Contacts/contactsModel'
import { useContacts } from '../Contacts/useContacts'
import { kindOf, knownOverlayName, usePersonNames, type NameKind } from './names'
import { namePrefill } from './messagesModel'
import { PersonAvatar } from './PersonAvatar'
import { InCommon, InCommonLine } from './InCommon'

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** What the popover and the tooltip say a name is. */
export function nameKindLine (kind: NameKind, t: (key: string) => string): string {
  return kind === 'generated' ? t('msg_person_generated')
    : kind === 'chosen' ? t('msg_person_chosen')
    : kind === 'certified' ? t('msg_person_certified')
    : t('msg_person_contact')
}

/** A person's sigil hue, as the face's symbol colour for this theme: only for thin accents (a quote's bar), never text. */
export function usePersonHue (person: string | undefined): string | undefined {
  const dark = useTheme().palette.mode === 'dark'
  return useMemo(() => (person ? sigilPalette(counterpartyHue({ kind: 'identityKey', value: person.toLowerCase() }), dark).foreground : undefined), [person, dark])
}

// ── The popover and the sheet, held once ─────────────────────────────────────

interface PersonCard {
  /** the popover about a person, beside the name or face that was clicked */
  open: (person: string, anchor: HTMLElement) => void
  /** "Name this person" (or Rename, for a contact) */
  name: (person: string) => void
}

const PersonCardContext = createContext<PersonCard | null>(null)

/** The popover and the sheet, for the screens inside (null outside Messages). */
export const usePersonCard = (): PersonCard | null => useContext(PersonCardContext)

export function PersonCardProvider ({ me, children }: { me: string; children: ReactNode }) {
  const [shown, setShown] = useState<{ person: string; anchor: HTMLElement } | null>(null)
  const [naming, setNaming] = useState('')
  const card = useMemo<PersonCard>(() => ({ open: (person, anchor) => setShown({ person, anchor }), name: person => { setShown(null); setNaming(person) } }), [])
  return <PersonCardContext.Provider value={card}>
    {children}
    <PersonPopover shown={shown} me={me} onClose={() => setShown(null)} onName={person => card.name(person)} />
    <NamePersonSheet person={naming} onClose={() => setNaming('')} />
  </PersonCardContext.Provider>
}

/** Name, where it came from, the identifier. In the tooltip as is; in the popover with Copy and the action. */
function PersonInfo ({ person, nameOf, inPopover = false }: { person: string; nameOf: (key: string) => string; inPopover?: boolean }) {
  const { t } = useTranslation()
  const kind = kindOf(nameOf, person)
  return <Box sx={{ minWidth: 0 }}>
    <Typography variant={inPopover ? 'subtitle2' : 'body2'} fontWeight={700} sx={{ overflowWrap: 'anywhere', ...(kind === 'generated' && inPopover && { color: 'text.secondary' }) }}>{nameOf(person)}</Typography>
    <Typography variant="caption" component="p" sx={{ mt: 0.25, color: inPopover ? 'text.secondary' : 'inherit', opacity: inPopover ? 1 : 0.85 }}>{nameKindLine(kind, t)}</Typography>
    {!inPopover && <Typography variant="caption" component="p" dir="ltr" sx={{ mt: 0.75, fontFamily: MONO, fontSize: 11, overflowWrap: 'anywhere', opacity: 0.85 }}>{person}</Typography>}
    {!inPopover && <InCommonLine person={person} />}
  </Box>
}

function PersonPopover ({ shown, me, onClose, onName }: { shown: { person: string; anchor: HTMLElement } | null; me: string; onClose: () => void; onName: (person: string) => void }) {
  const { t } = useTranslation()
  const { contacts } = useContacts()
  const nameOf = usePersonNames()
  // Keep showing who it was while the popover fades out.
  const [last, setLast] = useState(shown?.person ?? '')
  useEffect(() => { if (shown) setLast(shown.person) }, [shown])
  const person = shown?.person ?? last
  const contact = person ? findContact(contacts, person) : undefined
  return <Popover open={!!shown && !!shown.anchor.isConnected} anchorEl={shown?.anchor} onClose={onClose} anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}
    slotProps={{ paper: { role: 'dialog', 'aria-labelledby': 'msg-person-card-name', sx: { width: 320, borderRadius: 4, p: 2 } } as any }}>
    {person && <>
      <Stack direction="row" gap={1.5} alignItems="flex-start">
        <PersonAvatar person={person} me={me} size={44} faceOf={key => findContact(contacts, key)?.avatarURL || undefined} />
        <Box id="msg-person-card-name" sx={{ flex: 1, minWidth: 0 }}><PersonInfo person={person} nameOf={nameOf} inPopover /></Box>
      </Stack>
      <Typography variant="overline" color="text.secondary" component="h3" sx={{ display: 'block', mt: 1.5, lineHeight: 1.6 }}>{t('contacts_kind_identity_key')}</Typography>
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ userSelect: 'text' }}>
        <Typography variant="caption" dir="ltr" sx={{ fontFamily: MONO, fontSize: 11, overflowWrap: 'anywhere', flex: 1, minWidth: 0 }}>{person}</Typography>
        <Tooltip title={t('msg_cmd_copy_identifier')}><IconButton size="small" aria-label={t('msg_cmd_copy_identifier')} onClick={() => { void navigator.clipboard.writeText(person).then(() => toastCopied(true, t), () => toastCopied(false, t)) }}><CopyOutlineIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
      </Stack>
      {person !== me && <InCommon person={person} compact onNavigate={onClose} sx={{ mt: 1.5 }} />}
      {person !== me && <Button size="small" startIcon={contact ? <PencilOutlineIcon fontSize="small" /> : <PersonAddOutlineIcon fontSize="small" />} onClick={() => onName(person)}
        sx={{ mt: 1.5, borderRadius: 999, px: 1.5, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>
        {contact ? t('msg_person_rename') : t('msg_person_name')}
      </Button>}
    </>}
  </Popover>
}

/**
 * "Name this person": their name in your contacts. Filled in with your name for them (a contact),
 * else their certified name, else the name they chose, else empty (also when that name is shown
 * as a look-alike, `namePrefill`). Save adds or updates the
 * contact (a small wallet save, or this device only when the wallet can't pay for it).
 */
export function NamePersonSheet ({ person, onClose }: { person: string; onClose: () => void }) {
  const { t } = useTranslation()
  const { contacts, save } = useContacts()
  const [shown, setShown] = useState(person)
  useEffect(() => { if (person) setShown(person) }, [person])
  const who = person || shown
  const contact = who ? findContact(contacts, who) : undefined
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nameOf = usePersonNames()
  useEffect(() => {
    if (!person) return
    setError(''); setBusy(false)
    setName(namePrefill({ contact: findContact(contacts, person)?.name, certified: knownOverlayName(person), chosen: getMessenger()?.chosenNameOf(person) }, nameOf(person)))
  }, [person]) // eslint-disable-line react-hooks/exhaustive-deps
  const clean = cleanName(name)
  const submit = async () => {
    if (!who || !clean || busy) return
    const certified = knownOverlayName(who)
    const next: Contact = contact
      ? { ...contact, name: clean }
      : { kind: 'identity', recipient: who.toLowerCase(), name: clean, favourite: false, source: 'manual', addedAt: Date.now(), ...(certified ? { certifiedName: certified } : {}) }
    setBusy(true); setError('')
    try {
      const where = await save(next)
      if (where === 'local') toast.info(t('contacts_saved_local_toast', { name: contactLabel(next) }))
      else toast.success(t('contacts_saved_toast', { name: contactLabel(next) }))
      onClose()
    } catch (problem) {
      // Saving costs a tiny transaction: an empty wallet can't, and the wallet's own words for that are no help.
      setError(plainWalletError((problem as Error)?.message || '', t) || t('contacts_save_failed'))
    } finally { setBusy(false) }
  }
  return <BottomSheet open={!!person} onClose={onClose} busy={busy} width="xs" title={contact ? t('msg_person_rename') : t('msg_person_name')} description={t('msg_person_name_body')}
    icon={who ? <PersonAvatar person={who} size={32} faceOf={key => findContact(contacts, key)?.avatarURL || undefined} /> : undefined}
    actions={<Button variant="contained" size="large" fullWidth disabled={!clean || busy} onClick={() => void submit()}>{busy ? t('contacts_saving') : t('contacts_save')}</Button>}>
    <Box component="form" onSubmit={event => { event.preventDefault(); void submit() }}>
      <TextField fullWidth autoFocus label={t('contacts_name_field')} value={name} onChange={event => setName(event.target.value)} inputProps={{ maxLength: NAME_MAX }}
        error={!!error} helperText={error || ' '} />
      <Typography variant="caption" color="text.secondary" component="p" dir="ltr" sx={{ fontFamily: MONO, fontSize: 11, overflowWrap: 'anywhere' }}>{who}</Typography>
      <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
    </Box>
  </BottomSheet>
}

// ── Names and faces ──────────────────────────────────────────────────────────

/**
 * Around a person's name or face: a tooltip saying who they are, and on click the popover.
 * `focusable={false}` for a face beside a name that's already a stop for the keyboard.
 */
export function PersonTrigger ({ person, nameOf, children, focusable = true }: { person: string; nameOf: (key: string) => string; children: ReactNode; focusable?: boolean }) {
  const { t } = useTranslation()
  const card = usePersonCard()
  const name = nameOf(person)
  return <Tooltip title={<PersonInfo person={person} nameOf={nameOf} />} enterDelay={500} enterNextDelay={300} disableInteractive placement="top-start" describeChild>
    <Box component="button" type="button" tabIndex={focusable ? undefined : -1} aria-haspopup={card ? 'dialog' : undefined} aria-label={t('msg_person_about', { name })}
      onClick={event => { event.stopPropagation(); if (card) card.open(person, event.currentTarget) }}
      sx={{ all: 'unset', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', minWidth: 0, maxWidth: '100%', cursor: card ? 'pointer' : 'default', borderRadius: 1,
        '&:hover > .person-name': card ? { textDecoration: 'underline' } : {},
        '&:focus-visible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: 1 } }}>
      {children}
    </Box>
  </Tooltip>
}

/**
 * A person's name as text: "You" for you, else their name, in the secondary text colour when it's
 * generated (`quiet={false}` where the surrounding colours are inverted, as in your own bubble).
 * `interactive` adds the tooltip and popover.
 */
export function PersonLabel ({ person, self = false, nameOf, interactive = false, quiet = true, sx, ...props }: TypographyProps & { person: string; self?: boolean; nameOf: (key: string) => string; interactive?: boolean; quiet?: boolean }) {
  const { t } = useTranslation()
  const generated = !self && quiet && kindOf(nameOf, person) === 'generated'
  const label = <Typography noWrap {...props} className="person-name" sx={[{ minWidth: 0 }, ...(sx === undefined ? [] : Array.isArray(sx) ? sx : [sx]), generated && { color: 'text.secondary' }]}>{self ? t('msg_you') : nameOf(person)}</Typography>
  return interactive && !self && person ? <PersonTrigger person={person} nameOf={nameOf}>{label}</PersonTrigger> : label
}

/** Under a one-to-one chat's header, for someone who isn't a contact: "Not in your contacts" and Add to contacts. */
export function NotContactBar ({ person, nameOf }: { person: string; nameOf: (key: string) => string }) {
  const { t } = useTranslation()
  const card = usePersonCard()
  return <Stack direction="row" alignItems="center" gap={1} role="region" aria-label={t('msg_not_in_contacts')}
    sx={{ px: 2, py: 0.75, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator, bgcolor: theme => theme.tokens.fillTertiary }}>
    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 0.75, alignItems: 'baseline' }}>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ flexShrink: 0 }}>{t('msg_not_in_contacts')}</Typography>
      <InCommonLine person={person} both sx={{ color: 'text.secondary', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', '&::before': { content: '"·"', mr: 0.75 } }} />
    </Box>
    <Button size="small" startIcon={<PersonAddOutlineIcon sx={{ fontSize: 16 }} />} onClick={() => card?.name(person)} aria-label={t('msg_add_contact_name', { name: nameOf(person) })}
      sx={{ borderRadius: 999, px: 1.25, minHeight: 28, flexShrink: 0, color: 'text.primary' }}>{t('msg_add_contact')}</Button>
  </Stack>
}
