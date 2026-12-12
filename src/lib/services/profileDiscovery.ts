/**
 * Restore discovery: after a recovery phrase is imported, find the other profiles it backed up.
 * The same search as the phone apps (expo-wallet-toolbox core/profiles/discovery.ts), so a phrase
 * brings back the same profiles on every platform.
 *
 * The phrase does not say how many profiles were used, but each profile writes its history to
 * its own remote-backup account (the account derives from that profile's primary key). So probe
 * profile 1, 2, … in turn: a profile with a backup on any network exists; the first index with
 * none on every network ends the search. Found profiles are only registered here, with the
 * networks their backups are on (`restorePending`); each network is restored the first time the
 * profile opens there.
 *
 * A removed profile keeps its index as a marker: discovery passes over it (no probe, no
 * registration, and it does not end the search), so the profiles after it are still found.
 *
 * Known gap, as on the phone: a profile that never backed anything up stops the search, which
 * hides any profile after it. Adding a profile again brings back whatever exists at the next index.
 *
 * The probe (remote-backup manifest lookup) is passed in: the backup client lives in
 * services/backupCache. Nothing here touches the network itself.
 */
import { deriveMnemonicWallet } from '../utils/mnemonicRecovery'
import { NETWORKS, type WalletNetwork } from '../networkConfig'

/** Whether `primaryKey` has a remote backup on `chain`. May throw on a network error. */
export type ProfileProbe = (primaryKey: number[], chain: WalletNetwork) => Promise<boolean>

export interface DiscoverProfilesDeps {
  mnemonic: string
  probe: ProfileProbe
  /** Record profile `index` as existing on `network`, with backups on `chains` (which include `network`). Called in index order. */
  register: (index: number, network: WalletNetwork, chains: WalletNetwork[]) => Promise<void> | void
  /** Indices to pass over (removed profiles): not probed, not registered, not a stop. */
  skip?: (index: number) => boolean
  /** Networks to probe, in order. Default: every network the wallet can run on. */
  chains?: readonly WalletNetwork[]
  /** First index to probe. Default 1: profile 0 is the wallet being imported. */
  startIndex?: number
  /** Hard stop on the number of profiles probed. Default 50. */
  maxProfiles?: number
}

const ALL_CHAINS: readonly WalletNetwork[] = NETWORKS.map(network => network.id)

/** Probe profiles from `startIndex` until the first one with no backup; returns how many were registered. */
export async function discoverProfiles(deps: DiscoverProfilesDeps): Promise<number> {
  const start = deps.startIndex ?? 1
  const max = deps.maxProfiles ?? 50
  const chains = deps.chains ?? ALL_CHAINS
  let registered = 0
  for (let n = start; n < start + max; n++) {
    if (deps.skip?.(n)) continue
    const { keyBytes } = deriveMnemonicWallet(deps.mnemonic, n)
    const found: WalletNetwork[] = []
    try {
      for (const chain of chains) {
        if (await deps.probe(keyBytes, chain)) found.push(chain)
      }
    } catch (err) {
      // An outage is not evidence the profile is absent: stop without guessing, keeping what was
      // already found. Adding a profile later brings back the rest.
      console.warn(`[profiles] discovery stopped at profile ${n}:`, err)
      break
    }
    if (found.length === 0) break
    await deps.register(n, found.includes('main') ? 'main' : found[0], found)
    registered++
  }
  return registered
}
