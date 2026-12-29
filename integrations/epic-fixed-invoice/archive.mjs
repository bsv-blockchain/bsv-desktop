// ChainTracks V2 rotates historical headers into bulk storage. A missing
// flag alone proves nothing. Link the exact requested merkle root forward
// through raw 80-byte headers to an explicitly active live descendant.
import { createHash } from 'node:crypto'

const hex = (bytes) => Buffer.from(bytes).reverse().toString('hex')
const hash = (bytes) => createHash('sha256').update(bytes).digest()
const invalid = () => { throw Error('No active TTN header') }

export async function activeArchive(block, height, base, read, request = fetch) {
  if (block?.height !== height || !Number.isSafeInteger(height) || height <= 44000 ||
    height > 0xffffffff || Object.hasOwn(block, 'isActive')) invalid()
  const signal = AbortSignal.timeout(8000)
  let last
  // Bound both work and bandwidth even for a faulty source.
  const count = 512
  for (let start = height; start < height + 8192; start += count) {
    const res = await request(base + '/headers.bin?height=' + start + '&count=' + count,
      { redirect: 'error', signal })
    if (!res.ok || !res.body) invalid()
    const raw = Buffer.alloc(count * 80)
    let size = 0
    for await (const part of res.body) {
      if (size + part.length > raw.length) invalid()
      raw.set(part, size)
      size += part.length
    }
    if (size !== raw.length) invalid()
    for (let offset = 0; offset < size; offset += 80) {
      const bytes = raw.subarray(offset, offset + 80)
      if (last && !bytes.subarray(4, 36).equals(last)) invalid()
      last = hash(hash(bytes))
      if (start === height && offset === 0 &&
        (hex(last) !== block.hash || hex(bytes.subarray(36, 68)) !== block.merkleRoot)) invalid()
    }
    const end = start + count - 1
    const anchor = await read(end, signal)
    if (anchor?.height !== end || anchor.hash !== hex(last)) invalid()
    if (anchor.isActive === true) return { ...block, isActive: true }
    if (Object.hasOwn(anchor, 'isActive')) invalid()
  }
  invalid()
}
