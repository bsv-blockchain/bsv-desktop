/**
 * Before paying a saved person, a quick look at the identity overlay: does their certified name
 * still lead to the key we saved? Overlay results only (never our own contacts, which would
 * answer for themselves). Capped at KEY_CHECK_TIMEOUT_MS; a slow or failed look is 'unverified',
 * so it never holds up a payment. Judged by judgeKeyCheck (contactsModel.ts).
 */
import { IdentityClient, type WalletInterface } from '@bsv/sdk'
import { judgeKeyCheck, KEY_CHECK_TIMEOUT_MS, type Contact, type KeyCheck } from './contactsModel'

export async function checkContactKey(wallet: WalletInterface, originator: string, contact: Contact, timeoutMs = KEY_CHECK_TIMEOUT_MS): Promise<KeyCheck> {
  if (contact.kind !== 'identity' || !contact.certifiedName) return { result: 'skip' }
  const client = new IdentityClient(wallet, undefined, originator)
  const look = Promise.all([
    client.resolveByIdentityKey({ identityKey: contact.recipient, seekPermission: false }, { useContacts: false }),
    client.resolveByAttributes({ attributes: { any: contact.certifiedName }, seekPermission: false }, { useContacts: false }),
  ]).then(([byKey, byName]) => judgeKeyCheck(contact, byKey, byName))
  const timeout = new Promise<KeyCheck>(resolve => setTimeout(() => resolve({ result: 'unverified' }), timeoutMs))
  return Promise.race([look.catch((): KeyCheck => ({ result: 'unverified' })), timeout])
}
