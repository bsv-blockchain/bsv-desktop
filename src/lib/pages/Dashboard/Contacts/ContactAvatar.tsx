import { Box } from '@mui/material'
import SigilFace from '../../../components/sigil/SigilFace'
import { WalletOutlineIcon } from '../../../components/icons'
import type { Contact } from './contactsModel'

/**
 * A contact's picture: their certificate's photo, else their sigil (the same face they have in
 * Activity and on Home; your own wallets wear the marble avatar instead). An address gets a small
 * wallet mark. Decorative.
 */
export default function ContactAvatar({ contact, size = 40 }: { contact: Pick<Contact, 'name' | 'recipient' | 'kind' | 'avatarURL'>; size?: number }) {
  return <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
    <SigilFace recipient={contact.recipient} kind={contact.kind} photo={contact.avatarURL} size={size} />
    {contact.kind === 'address' && <Box sx={{ position: 'absolute', right: -2, bottom: -2, width: Math.round(size * 0.45), height: Math.round(size * 0.45), borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: 'background.paper', boxShadow: theme => `0 0 0 2px ${theme.palette.background.paper}` }}>
      <WalletOutlineIcon sx={{ fontSize: Math.round(size * 0.3), color: 'text.secondary' }} />
    </Box>}
  </Box>
}
