/**
 * The desktop's adapter over @bsv/backup-cache-client: the deadline and the response cap.
 * The proof header itself is the package's own, tested there.
 */
import { describe, expect, it } from 'vitest'
import { PrivateKey } from '@bsv/sdk'
import { BACKUP_REQUEST_TIMEOUT_MS, BackupClient, BackupHttpError, withBackupRequestTimeout } from '../src/lib/services/backupCache/client'
import { MAX_RESTORE_RESPONSE_BYTES } from '../src/lib/services/backupCache/constants'

const primary = new PrivateKey(1).toArray('be', 32)

const limits = { maxBlobBytes: 1000, maxBodyBytes: 1000, serverIdentityKey: new PrivateKey(7).toPublicKey().toString(), status: 'success' }

describe('backup client', () => {
  it('reads a blob through the capped reader', async () => {
    const fetchImpl = (async (input: any) => String(input).endsWith('/v1/limits')
      ? new Response(JSON.stringify(limits), { status: 200 })
      : new Response(new Uint8Array([1, 2, 3]), { status: 200 })) as typeof fetch
    const client = new BackupClient('https://backup.example', primary, 'main', fetchImpl)
    expect(Array.from(await client.blob('a'.repeat(32), 1, 1))).toEqual([1, 2, 3])
  })

  it('refuses a body over the cap even when no Content-Length was shown', async () => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > MAX_RESTORE_RESPONSE_BYTES / chunk.length + 2) { controller.close(); return }
        sent++
        controller.enqueue(chunk)
      }
    })
    const wrapped = withBackupRequestTimeout((async () => new Response(stream, { status: 200 })) as typeof fetch)
    const response = await wrapped('https://backup.example/blob')
    await expect(response.arrayBuffer()).rejects.toBeInstanceOf(BackupHttpError)
    // it stopped reading well before the end of the stream
    expect(sent).toBeLessThan(MAX_RESTORE_RESPONSE_BYTES / chunk.length + 3)
  })

  it('refuses a response that declares more than the cap', async () => {
    const wrapped = withBackupRequestTimeout((async () => new Response('x', { status: 200, headers: { 'content-length': String(MAX_RESTORE_RESPONSE_BYTES + 1) } })) as typeof fetch)
    await expect(wrapped('https://backup.example/blob')).rejects.toMatchObject({ code: 'ERR_RESPONSE_TOO_LARGE' })
  })

  it('gives up on a request that never answers', async () => {
    expect(BACKUP_REQUEST_TIMEOUT_MS).toBeGreaterThan(0)
    const never = (async (_input: any, init?: RequestInit) => await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })) as typeof fetch
    const wrapped = withBackupRequestTimeout(never)
    const controller = new AbortController()
    const pending = wrapped('https://backup.example/x', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toBeDefined()
  })

  it('never sends the wallet identity key: it signs as the derived pseudonym', async () => {
    let header = ''
    const fetchImpl = (async (input: any, init?: RequestInit) => {
      if (String(input).endsWith('/v1/limits')) return new Response(JSON.stringify(limits), { status: 200 })
      header = (init?.headers as Record<string, string>)['X-Bsv-Auth']
      return new Response(JSON.stringify({ devices: [] }), { status: 200 })
    }) as typeof fetch
    await new BackupClient('https://backup.example', primary, 'main', fetchImpl).manifest()
    const proof = JSON.parse(Buffer.from(header, 'base64').toString('utf8'))
    expect(proof.identityKey).toBe('03078c66c5f14fdaab3ab1ec6ce0cd4efd736ad35afeed09826dff11e7ce1b1bdb')
    expect(proof.identityKey).not.toBe(new PrivateKey(primary).toPublicKey().toString())
    expect(proof.action).toContain('/v1/manifest')
  })
})
