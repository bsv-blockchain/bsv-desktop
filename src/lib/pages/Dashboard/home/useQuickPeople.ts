import { personLabel } from '../../../components/sigil/identityDisplay'
/**
 * People to pay in one click: favourites first, then people paid lately, at most five. Shared by
 * the home screen's balance card and the tray menu.
 */
import { useContext, useEffect, useMemo, useState } from 'react'

import { WalletContext } from '../../../WalletContext'
import { useContacts } from '../Contacts/useContacts'
import { contactLabel, findContact, shortRecipient, sortContacts } from '../Contacts/contactsModel'
import { readRecents, recentsStorageKey, subscribeRecents, type RecentRecipient } from '../Payments/recentRecipients'
import type { QuickPerson } from './BalanceCard'

export function useQuickPeople(limit = 5): QuickPerson[] {
  const { chain } = useContext(WalletContext)
  const { contacts, identity } = useContacts()
  const [recents, setRecents] = useState<RecentRecipient[]>([])
  const recentsKey = identity ? recentsStorageKey(identity, chain) : ''
  useEffect(() => { if (!recentsKey) return; setRecents(readRecents(recentsKey)); return subscribeRecents(key => { if (key === recentsKey) setRecents(readRecents(recentsKey)) }) }, [recentsKey])
  return useMemo<QuickPerson[]>(() => {
    const favourites = sortContacts(contacts.filter(contact => contact.favourite)).map(contact => ({ recipient: contact.recipient, kind: contact.kind, name: contactLabel(contact), photo: contact.avatarURL }))
    const lately = recents.filter(row => !favourites.some(person => person.recipient.toLowerCase() === row.recipient.toLowerCase()))
      .map(row => { const saved = findContact(contacts, row.recipient); return { recipient: row.recipient, kind: row.kind, name: saved ? contactLabel(saved) : personLabel(row.recipient, row.name), photo: saved?.avatarURL } })
    return [...favourites, ...lately].slice(0, limit)
  }, [contacts, recents, limit])
}
