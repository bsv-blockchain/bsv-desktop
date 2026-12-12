/**
 * Backup identity derivation (port of BSV Wallet's `core/backup/derive.ts`).
 *
 * One derived key serves two purposes: it signs every auth proof, so the server only ever
 * sees a pseudonym and never the wallet's real identity key; and it is the encryption key,
 * used with counterparty 'self' so the server cannot decrypt what it stores.
 *
 * The chain is part of the derivation (via the keyID), so each network gets an unrelated
 * pseudonym and an unrelated encryption key.
 */
import { CompletedProtoWallet, KeyDeriver, PrivateKey } from '@bsv/sdk'
import { BACKUP_PROTOCOL, backupKeyId, type BackupChain } from './constants'

/**
 * Derive the backup-only wallet from a profile's primary key (m/0'/n') and the network.
 *
 * Each profile has its own primary key, so each profile backs up to its own pseudonym.
 */
export function deriveBackupWallet(primaryKey: number[], chain: BackupChain): CompletedProtoWallet {
  return new CompletedProtoWallet(deriveBackupKey(primaryKey, chain))
}

/** The private key behind the backup identity for one network. */
export function deriveBackupKey(primaryKey: number[], chain: BackupChain): PrivateKey {
  const deriver = new KeyDeriver(new PrivateKey(primaryKey))
  return deriver.derivePrivateKey(BACKUP_PROTOCOL, backupKeyId(chain), 'self')
}

/** The server-visible account address: a compressed public key in DER hex. */
export function backupPseudonym(primaryKey: number[], chain: BackupChain): string {
  return deriveBackupKey(primaryKey, chain).toPublicKey().toString()
}
