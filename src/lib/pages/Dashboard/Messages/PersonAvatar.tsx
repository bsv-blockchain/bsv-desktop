/**
 * Faces in Messages. Other people wear what Contacts gives them (ContactAvatar: their certificate's
 * photo when they're saved with one, else their sigil); you wear your own profile's avatar
 * (WalletAvatar, with the profile's name and colour, as in the profile menu). A group is up to
 * three of its members' faces overlapping. An agent's face has a sparkles badge (agents.tsx).
 * All decorative: the name is written beside them.
 */
import { useCallback, useContext } from 'react'
import { Box } from '@mui/material'
import WalletAvatar from '../../../components/WalletAvatar'
import { WalletContext } from '../../../WalletContext'
import ContactAvatar from '../Contacts/ContactAvatar'
import { AgentBadge, useAgent } from './agents'
import { useContacts } from '../Contacts/useContacts'
import { findContact } from '../Contacts/contactsModel'

/** A person's certificate photo (from Contacts), if they're saved with one. */
export type FaceOf = (key: string) => string | undefined

/**
 * A function from identity key to photo, the same function until contacts change (so rows that
 * take it can skip rendering again).
 */
export function usePersonFaces (): FaceOf {
  const { contacts } = useContacts()
  return useCallback((key: string) => findContact(contacts, key)?.avatarURL || undefined, [contacts])
}

/** The open profile's avatar: its colour and name, following changes in Wallet settings. */
function SelfAvatar ({ size }: { size: number }) {
  const { activeProfile } = useContext(WalletContext)
  return <WalletAvatar name={activeProfile?.name ?? ''} identityKey={activeProfile?.identityKey} size={size} />
}

export function PersonAvatar ({ person, me, size = 40, faceOf }: { person: string; me?: string; size?: number; faceOf?: FaceOf }) {
  const agent = useAgent(person)
  if (me && person === me) return <SelfAvatar size={size} />
  const face = <ContactAvatar contact={{ name: '', recipient: person, kind: 'identity', avatarURL: faceOf?.(person) }} size={size} />
  // An agent wears a small sparkles badge at the bottom right.
  return agent ? <Box sx={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>{face}<AgentBadge size={size} /></Box> : face
}

/**
 * A chat's picture: the other person's face; a group's up to three members' faces (two sit
 * corner to corner, three as a triangle); yours for a chat with only you in it.
 */
export function ChatAvatar ({ others, group, me, size = 40, faceOf }: { others: string[]; group: boolean; me?: string; size?: number; faceOf?: FaceOf }) {
  if (!others.length) return <SelfAvatar size={size} />
  if (!group || others.length === 1) return <PersonAvatar person={others[0]} me={me} size={size} faceOf={faceOf} />
  const members = others.slice(0, 3)
  const d = Math.round(size * (members.length === 2 ? 0.64 : 0.56))
  const spots = members.length === 2
    ? [{ left: 0, top: 0 }, { left: size - d, top: size - d }]
    : [{ left: Math.round((size - d) / 2), top: 0 }, { left: 0, top: size - d }, { left: size - d, top: size - d }]
  return <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
    {members.map((person, index) => <Box key={person} sx={{ position: 'absolute', ...spots[index], width: d, height: d, borderRadius: '50%', display: 'flex', boxShadow: theme => `0 0 0 ${size >= 36 ? 2 : 1.5}px ${theme.palette.background.paper}` }}>
      <PersonAvatar person={person} me={me} size={d} faceOf={faceOf} />
    </Box>)}
  </Box>
}
