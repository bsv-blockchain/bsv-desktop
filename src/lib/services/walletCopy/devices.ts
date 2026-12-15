/**
 * "Your devices": the phones this wallet was copied to or from, on this computer only (no pairing
 * is kept; every copy scans again). Per wallet (profile 0's identity), newest first. A phone copied
 * both ways shows once per direction.
 */
export type CopyDirection = 'to' | 'from'
export interface CopiedDevice { name: string, platform: string, lastCopiedAt: number, direction: CopyDirection }

const devicesKey = (identityKey: string) => `walletCopy.devices.v1:${identityKey}`

export function readDevices (identityKey: string, storage: Pick<Storage, 'getItem'> = localStorage): CopiedDevice[] {
  try {
    const list = JSON.parse(storage.getItem(devicesKey(identityKey)) || '[]')
    return Array.isArray(list)
      ? list.filter(d => typeof d?.name === 'string' && Number.isFinite(d?.lastCopiedAt))
        .map(d => ({ name: d.name.slice(0, 40), platform: typeof d.platform === 'string' ? d.platform : '', lastCopiedAt: d.lastCopiedAt, direction: d.direction === 'from' ? 'from' : 'to' }))
      : []
  } catch { return [] }
}

export function rememberDevice (identityKey: string, device: CopiedDevice, storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): void {
  if (!identityKey) return
  const others = readDevices(identityKey, storage).filter(d => !(d.name === device.name && d.direction === device.direction))
  try { storage.setItem(devicesKey(identityKey), JSON.stringify([device, ...others].slice(0, 20))) } catch { /* full: the list is only a convenience */ }
}

/** A device's name kept on one line (non-breaking spaces): balanced titles shouldn't split "MacBook / Pro". */
export const keepTogether = (name: string): string => name.replace(/ /g, ' ')
