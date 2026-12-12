/**
 * App-side adapter over `@bsv/backup-cache-client` (port of BSV Wallet's `core/backup/client.ts`).
 *
 * The service answers CORS with `*`, so the renderer calls it directly with `fetch`.
 *
 * The wire client lives in the npm package (published from
 * go-private-backup-cache/ts-client) and speaks the server's stateless
 * per-request auth-proof protocol: one signed header per request, no
 * handshake, no session, so uploads and downloads stream end to end and the
 * server's blob cap is what GET /v1/limits says (200 MiB after the
 * transaction-storage-capacity work) rather than a constant baked in here.
 *
 * This module keeps the two app-specific decisions out of the package:
 *
 *  - IDENTITY. Requests authenticate as the backup pseudonym derived from the
 *    wallet's m/0'/0' key, never the wallet's identity key. The constructor
 *    takes the primary key and derives the wallet itself so no call site can
 *    accidentally hand the client the real identity.
 *
 *  - TIMEOUTS. The monitor awaits its tasks, so a request that never answers
 *    holds the task pending indefinitely — observed on device as BackupPush
 *    passes running past 100 seconds. Every request is bounded here; a backup
 *    is never urgent, and giving up until the next pass is strictly better
 *    than occupying the monitor.
 */
import {
  BackupCacheClient,
  BackupHttpError,
  ERR_BLOB_TOO_LARGE,
  ERR_SEQ_CONFLICT,
  type DeviceSummary,
  type Limits,
  type LogEntry
} from '@bsv/backup-cache-client'
import { MAX_RESTORE_RESPONSE_BYTES, type BackupChain } from './constants'
import { deriveBackupWallet } from './derive'

export { BackupHttpError, ERR_BLOB_TOO_LARGE, ERR_SEQ_CONFLICT }
export type { DeviceSummary, Limits, LogEntry }

/**
 * Ceiling on any single backup request.
 *
 * Applies per HTTP request. The stateless proof protocol needs exactly one
 * request per operation (the old BRC-103 handshake needed two), so this now
 * bounds each operation outright.
 */
export const BACKUP_REQUEST_TIMEOUT_MS = 30_000

export class BackupClient extends BackupCacheClient {
  /**
   * @param baseUrl origin of the backup service, no trailing slash or path
   *   prefix — the request URI is signed into every proof, so a prefix the
   *   server does not see identically would fail all of them.
   * @param primaryKey the wallet's m/0'/0' key, from which the pseudonym is derived.
   * @param chain the network this client serves. Each chain derives a different
   *   pseudonym, so each network's log lives in its own server account.
   * @param fetchImpl injectable transport for tests; production uses the renderer's `fetch`.
   */
  constructor(baseUrl: string, primaryKey: number[], chain: BackupChain, fetchImpl?: typeof fetch) {
    super({
      baseUrl,
      wallet: deriveBackupWallet(primaryKey, chain),
      // The wrapper keeps the global fetch's receiver; a bare method reference throws "Illegal invocation".
      fetch: withBackupRequestTimeout(fetchImpl ?? ((input, init) => fetch(input, init)))
    })
  }

  /**
   * Append a chunk. Accepts the codec's `number[]` ciphertext alongside the
   * package's own body shapes, so encodeChunk's output flows straight through.
   */
  override async append(
    deviceId: string,
    generation: number,
    seq: number,
    prevSha256: string | undefined,
    body: Uint8Array | Blob | number[]
  ): Promise<{ seq: number; sha256: string; size: number }> {
    const bytes = Array.isArray(body) ? new Uint8Array(body) : body
    return await super.append(deviceId, generation, seq, prevSha256, bytes)
  }
}

/**
 * Apply one deadline to transport and body decoding. The renderer has no native receive cap,
 * so Content-Length is checked here before the body is read (the service always sends it).
 */
export function withBackupRequestTimeout(transport: typeof fetch): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController()
    const callerSignal =
      init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null)
    const deadline = Date.now() + BACKUP_REQUEST_TIMEOUT_MS

    async function bounded<T>(operation: () => Promise<T>): Promise<T> {
      let timer: ReturnType<typeof setTimeout> | undefined
      let rejectStopped!: (reason: unknown) => void
      const stopped = new Promise<never>((_resolve, reject) => {
        rejectStopped = reject
      })
      const cancel = (reason: unknown) => {
        // Reject before aborting: a transport's synchronous AbortError must not
        // mask the more useful timeout or caller-supplied cancellation reason.
        rejectStopped(reason)
        controller.abort(reason)
      }
      const onAbort = () => {
        const error = new Error('Backup request aborted')
        error.name = 'AbortError'
        cancel(callerSignal?.reason ?? error)
      }
      try {
        const remaining = deadline - Date.now()
        if (callerSignal?.aborted) {
          onAbort()
          return await stopped
        }
        callerSignal?.addEventListener('abort', onAbort)
        const onTimeout = () =>
          cancel(new Error(`Backup request timed out after ${BACKUP_REQUEST_TIMEOUT_MS}ms: ${String(input)}`))
        if (remaining <= 0) {
          onTimeout()
          return await stopped
        }
        timer = setTimeout(onTimeout, remaining)
        ;(timer as { unref?: () => void }).unref?.()
        return await Promise.race([operation(), stopped])
      } finally {
        if (timer != null) clearTimeout(timer)
        callerSignal?.removeEventListener('abort', onAbort)
      }
    }

    const response = await bounded(() => transport(input, { ...init, signal: controller.signal }))
    const declaredLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_RESTORE_RESPONSE_BYTES) {
      throw new BackupHttpError(
        response.status,
        'ERR_RESPONSE_TOO_LARGE',
        `response declared ${declaredLength} bytes, over the ${MAX_RESTORE_RESPONSE_BYTES}-byte restore cap`
      )
    }
    const readJson = response.json.bind(response)
    const readArrayBuffer = response.arrayBuffer.bind(response)
    response.json = () => bounded(readJson)
    // A browser hides Content-Length from a cross-origin page, so the check above can pass a
    // body of any size. Count the bytes as they arrive and stop at the cap.
    response.arrayBuffer = () => bounded(() => readCapped(response, readArrayBuffer))
    return response
  }
}

/** Read a body, refusing more than MAX_RESTORE_RESPONSE_BYTES, whatever the headers said. */
async function readCapped(response: Response, fallback: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
  const body = response.body
  if (body == null) return await fallback()
  const reader = body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_RESTORE_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {})
      throw new BackupHttpError(
        response.status,
        'ERR_RESPONSE_TOO_LARGE',
        `response is over the ${MAX_RESTORE_RESPONSE_BYTES}-byte restore cap`
      )
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out.buffer
}
