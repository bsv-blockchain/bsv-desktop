/**
 * The Noise core (src/lib/services/walletCopy/noise.ts) against the official test vector for
 * Noise_NKpsk0_25519_AESGCM_SHA256 (cacophony). The vector's suite is built from Node's own
 * crypto (X25519, AES-256-GCM, SHA-256), only here: the app uses secp256k1 from @bsv/sdk.
 * Reproducing every byte proves the key schedule, the PSK handling, the AES-GCM nonce and
 * associated data, and the split, which the real suite shares.
 */
import { describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import fixture from './fixtures/noise-nkpsk0-25519-aesgcm-sha256.json'
import { NKpsk0Initiator, NKpsk0Responder, type NoiseKeyPair, type NoiseSuite, type NoiseSession } from '../src/lib/services/walletCopy/noise'

const hex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex')

const X25519_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex')
const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex')
const privateKeyObject = (raw: Uint8Array) => crypto.createPrivateKey({ key: Buffer.concat([X25519_PKCS8, raw]), format: 'der', type: 'pkcs8' })
const x25519Pair = (raw: Uint8Array): NoiseKeyPair => {
  const pub = crypto.createPublicKey(privateKeyObject(raw)).export({ format: 'der', type: 'spki' })
  return { privateKey: raw, publicKey: Uint8Array.from(pub.subarray(pub.length - 32)) }
}

/** AES-GCM nonce per Noise §12.4: 4 zero bytes, then the counter big-endian */
export const gcmNonce = (n: number) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b }

const nodeSuite: NoiseSuite = {
  name: '25519_AESGCM_SHA256',
  publicKeyLength: 32,
  generateKeyPair: () => x25519Pair(Uint8Array.from(crypto.randomBytes(32))),
  dh: (priv, pub) => Uint8Array.from(crypto.diffieHellman({
    privateKey: privateKeyObject(priv),
    publicKey: crypto.createPublicKey({ key: Buffer.concat([X25519_SPKI, pub]), format: 'der', type: 'spki' }),
  })),
  hash: data => Uint8Array.from(crypto.createHash('sha256').update(data).digest()),
  hmac: (key, data) => Uint8Array.from(crypto.createHmac('sha256', key).update(data).digest()),
  encrypt: async (key, n, ad, pt) => {
    const c = crypto.createCipheriv('aes-256-gcm', key, gcmNonce(n)); c.setAAD(ad)
    return Uint8Array.from(Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]))
  },
  decrypt: async (key, n, ad, ct) => {
    const d = crypto.createDecipheriv('aes-256-gcm', key, gcmNonce(n)); d.setAAD(ad); d.setAuthTag(ct.subarray(ct.length - 16))
    return Uint8Array.from(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]))
  },
}

describe('Noise NKpsk0 core: official vector (25519_AESGCM_SHA256)', () => {
  const v = fixture.vector
  it('reproduces both handshake messages, the handshake hash and every transport message', async () => {
    const responderStatic = x25519Pair(hex(v.resp_static))
    expect(toHex(responderStatic.publicKey)).toBe(v.init_remote_static)
    const initiator = new NKpsk0Initiator({ suite: nodeSuite, prologue: hex(v.init_prologue), psk: hex(v.init_psks[0]), responderStatic: responderStatic.publicKey, ephemeral: x25519Pair(hex(v.init_ephemeral)) })
    const responder = new NKpsk0Responder({ suite: nodeSuite, prologue: hex(v.resp_prologue), psk: hex(v.resp_psks[0]), staticKeyPair: responderStatic, ephemeral: x25519Pair(hex(v.resp_ephemeral)) })

    const m1 = await initiator.writeMessage1(hex(v.messages[0].payload))
    expect(toHex(m1)).toBe(v.messages[0].ciphertext)
    expect(toHex(await responder.readMessage1(m1))).toBe(v.messages[0].payload)

    const { message: m2, session: responderSession } = await responder.writeMessage2(hex(v.messages[1].payload))
    expect(toHex(m2)).toBe(v.messages[1].ciphertext)
    const initiatorSession = await initiator.readMessage2(m2)
    expect(toHex(initiatorSession.remotePayload)).toBe(v.messages[1].payload)
    expect(toHex(initiatorSession.handshakeHash)).toBe(v.handshake_hash)
    expect(toHex(responderSession.handshakeHash)).toBe(v.handshake_hash)

    // After the handshake the vector alternates: initiator, responder, initiator, …
    for (let i = 2; i < v.messages.length; i++) {
      const [from, to]: NoiseSession[] = i % 2 === 0 ? [initiatorSession, responderSession] : [responderSession, initiatorSession]
      const ct = await from.send.encryptWithAd(new Uint8Array(0), hex(v.messages[i].payload))
      expect(toHex(ct)).toBe(v.messages[i].ciphertext)
      expect(toHex(await to.receive.decryptWithAd(new Uint8Array(0), ct))).toBe(v.messages[i].payload)
    }
  })

  it('refuses message 1 made with another PSK, and a tampered message 2', async () => {
    const responderStatic = nodeSuite.generateKeyPair()
    const psk = Uint8Array.from(crypto.randomBytes(32))
    const wrong = new NKpsk0Initiator({ suite: nodeSuite, prologue: new Uint8Array(0), psk: Uint8Array.from(crypto.randomBytes(32)), responderStatic: responderStatic.publicKey })
    const responder = new NKpsk0Responder({ suite: nodeSuite, prologue: new Uint8Array(0), psk, staticKeyPair: responderStatic })
    await expect(responder.readMessage1(await wrong.writeMessage1(new Uint8Array(0)))).rejects.toThrow()

    const initiator = new NKpsk0Initiator({ suite: nodeSuite, prologue: new Uint8Array(0), psk, responderStatic: responderStatic.publicKey })
    const fresh = new NKpsk0Responder({ suite: nodeSuite, prologue: new Uint8Array(0), psk, staticKeyPair: responderStatic })
    await fresh.readMessage1(await initiator.writeMessage1(new Uint8Array(0)))
    const { message } = await fresh.writeMessage2(new Uint8Array(0))
    message[message.length - 1] ^= 1
    await expect(initiator.readMessage2(message)).rejects.toThrow()
  })
})

export { nodeSuite }

// ---- The real suite (secp256k1 from @bsv/sdk, AES-GCM from WebCrypto) ----
import { gcmNonce as suiteNonce, keyPairFromPrivate, secp256k1Suite, webCryptoAead } from '../src/lib/services/walletCopy/suite'

describe('wallet copy suite: secp256k1_AESGCM_SHA256', () => {
  const suite = secp256k1Suite(webCryptoAead)

  it('WebCrypto AES-GCM reproduces the official vector too (Noise nonce and associated data)', async () => {
    const v = fixture.vector
    const viaWebCrypto: NoiseSuite = { ...nodeSuite, encrypt: (k, n, ad, pt) => webCryptoAead.seal(k, suiteNonce(n), ad, pt), decrypt: (k, n, ad, ct) => webCryptoAead.open(k, suiteNonce(n), ad, ct) }
    const responderStatic = x25519Pair(hex(v.resp_static))
    const initiator = new NKpsk0Initiator({ suite: viaWebCrypto, prologue: hex(v.init_prologue), psk: hex(v.init_psks[0]), responderStatic: responderStatic.publicKey, ephemeral: x25519Pair(hex(v.init_ephemeral)) })
    expect(toHex(await initiator.writeMessage1(hex(v.messages[0].payload)))).toBe(v.messages[0].ciphertext)
  })

  it('hashes like Node (SHA-256, HMAC-SHA-256)', () => {
    const data = Uint8Array.from(crypto.randomBytes(100)); const key = Uint8Array.from(crypto.randomBytes(32))
    expect(toHex(suite.hash(data))).toBe(crypto.createHash('sha256').update(data).digest('hex'))
    expect(toHex(suite.hmac(key, data))).toBe(crypto.createHmac('sha256', key).update(data).digest('hex'))
  })

  it('DH hashes the exact compressed shared point, including its parity', () => {
    // OpenSSL via node:crypto, independent of the SDK. Multiplying ±3G by 2 gives
    // ±6G. SHA-256 of getPublicKey(null, 'compressed') for 6 and order - 6
    // distinguishes the two results even though computeSecret returns the same x.
    const secret = hex('02'.padStart(64, '0'))
    const peerX = 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9'
    expect(toHex(suite.dh(secret, hex('02' + peerX)))).toBe('c7d9ba2fa1496c81be20038e5c608f2fd5d0246d8643783730df6c2bbb855cb2')
    expect(toHex(suite.dh(secret, hex('03' + peerX)))).toBe('ac054eb1b542028702d6f189e45653e1261c21bb79540ff00e2d46c8269a7731')
  })

  it('DH: both sides agree and bad keys are refused', () => {
    const a = suite.generateKeyPair(); const b = suite.generateKeyPair()
    expect(a.publicKey.length).toBe(33)
    expect(toHex(suite.dh(a.privateKey, b.publicKey))).toBe(toHex(suite.dh(b.privateKey, a.publicKey)))
    // Electron's node:crypto lacks secp256k1. Keep the extra randomized cross-check where available.
    if (crypto.getCurves().includes('secp256k1')) {
      const ecdh = crypto.createECDH('secp256k1'); ecdh.setPrivateKey(Buffer.from(a.privateKey))
      const x = ecdh.computeSecret(Buffer.from(b.publicKey))
      const candidates = [2, 3].map(prefix => crypto.createHash('sha256').update(Buffer.concat([Buffer.of(prefix), x])).digest('hex'))
      expect(candidates).toContain(toHex(suite.dh(a.privateKey, b.publicKey)))
    }
    expect(() => suite.dh(a.privateKey, new Uint8Array(33))).toThrow()
    const offCurve = Uint8Array.from(b.publicKey); offCurve[0] = 0x04
    expect(() => suite.dh(a.privateKey, offCurve)).toThrow()
    expect(toHex(keyPairFromPrivate(a.privateKey).publicKey)).toBe(toHex(a.publicKey))
  })

  it('a full handshake and transport both ways', async () => {
    const responderStatic = suite.generateKeyPair(); const psk = Uint8Array.from(crypto.randomBytes(32))
    const prologue = new TextEncoder().encode('bsv-copy/1test')
    const initiator = new NKpsk0Initiator({ suite, prologue, psk, responderStatic: responderStatic.publicKey })
    const responder = new NKpsk0Responder({ suite, prologue, psk, staticKeyPair: responderStatic })
    const hello = await responder.readMessage1(await initiator.writeMessage1(new TextEncoder().encode('{"v":1}')))
    expect(new TextDecoder().decode(hello)).toBe('{"v":1}')
    const { message, session: r } = await responder.writeMessage2(new TextEncoder().encode('{"v":1,"r":true}'))
    const i = await initiator.readMessage2(message)
    expect(toHex(i.handshakeHash)).toBe(toHex(r.handshakeHash))
    const big = Uint8Array.from(crypto.randomBytes(60000))
    expect(toHex(await r.receive.decryptWithAd(new Uint8Array(0), await i.send.encryptWithAd(new Uint8Array(0), big)))).toBe(toHex(big))
    expect(toHex(await i.receive.decryptWithAd(new Uint8Array(0), await r.send.encryptWithAd(new Uint8Array(0), big)))).toBe(toHex(big))
    // a replayed message is refused (the counter has moved on)
    const once = await i.send.encryptWithAd(new Uint8Array(0), Uint8Array.of(1))
    await r.receive.decryptWithAd(new Uint8Array(0), once)
    await expect(r.receive.decryptWithAd(new Uint8Array(0), once)).rejects.toThrow()
  })
})
