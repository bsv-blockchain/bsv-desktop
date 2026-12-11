/**
 * A name for a wallet that has no profiles of its own to rename (a private-key wallet's "Default",
 * a WAB wallet's profile): kept on this computer, by identity key. Recovery-phrase profiles are
 * renamed in the wallet itself instead (MnemonicProfileWalletManager.renameProfile).
 */
const key = (identityKey: string) => `walletLabel:${identityKey.toLowerCase()}`

export function readWalletLabel(identityKey: string | null | undefined, storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): string {
  if (!identityKey) return ''
  try { return (storage?.getItem(key(identityKey)) || '').trim() } catch { return '' }
}

export function writeWalletLabel(identityKey: string, label: string, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  try { if (label.trim()) storage?.setItem(key(identityKey), label.trim()); else storage?.removeItem(key(identityKey)) } catch { /* kept for this session */ }
}
