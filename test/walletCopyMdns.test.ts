/**
 * Wallet copy's own Bonjour announcer (electron/walletCopy/mdns.ts), the one Windows and Linux
 * use: a phone asking on the network for `_bsvcopy._tcp` gets this computer's one-time instance,
 * its port and an address back. Asked the way a phone asks (a multicast query to 224.0.0.251:5353
 * from another port), next to whatever else holds port 5353 (Windows' own mDNS, Avahi).
 *
 * Not on macOS: there the system's mDNSResponder owns 5353 and the app registers through it
 * (dns-sd / the helper) instead. Runs in CI on Windows and Linux (.github/workflows/test-build.yml).
 */
import { describe, expect, it } from 'vitest'
import dgram from 'node:dgram'
import { announce, encodeName, localIPv4s } from '../electron/walletCopy/mdns'

const SERVICE = '_bsvcopy._tcp'
const lan = localIPv4s().find(a => !a.address.startsWith('169.254'))

function ptrQuery (): Buffer {
  const header = Buffer.alloc(12)
  header.writeUInt16BE(0x4242, 0) // id
  header.writeUInt16BE(1, 4) // one question
  const tail = Buffer.alloc(4)
  tail.writeUInt16BE(12, 0) // PTR
  tail.writeUInt16BE(1, 2) // IN
  return Buffer.concat([header, encodeName(`${SERVICE}.local`), tail])
}

describe.skipIf(process.platform === 'darwin' || !lan)('wallet copy: our Bonjour announcer answers a phone', () => {
  it('a PTR query for _bsvcopy._tcp gets the instance, its port and an address', async () => {
    const instance = 'Ab3dEfGhIjKlMnOpQrStUv'
    const port = 47123
    const announcer = await announce({ instance, serviceType: SERVICE, port })
    const asker = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    try {
      const answer = await new Promise<Buffer>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no answer within 5 s')), 5000)
        asker.on('message', msg => {
          // ours, not someone else's (other mDNS traffic on the network)
          if (msg.includes(Buffer.from(instance))) { clearTimeout(timer); resolve(msg) }
        })
        asker.bind(0, () => {
          asker.setMulticastInterface(lan!.address)
          asker.setMulticastLoopback(true)
          const send = () => asker.send(ptrQuery(), 5353, '224.0.0.251')
          send(); setTimeout(send, 1000); setTimeout(send, 2500)
        })
      })
      expect(answer.readUInt16BE(2) & 0x8000).toBe(0x8000) // a response
      const portBytes = Buffer.alloc(2); portBytes.writeUInt16BE(port)
      expect(answer.includes(portBytes)).toBe(true) // the SRV carries the port
      const a = Buffer.from(lan!.address.split('.').map(Number))
      expect(localIPv4s().some(({ address }) => answer.includes(Buffer.from(address.split('.').map(Number))))).toBe(true)
      void a
    } finally {
      asker.close()
      await announcer.stop()
    }
  }, 15_000)
})
