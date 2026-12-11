/**
 * Printing the emergency kit, in the renderer only: the kit's page goes into a hidden frame,
 * the frame's own print() opens the system print window (on macOS, PDF → Save as PDF keeps a
 * copy), and the frame is emptied and removed as soon as printing ends.
 *
 * The secret only ever lives in that frame while it prints: it isn't logged, isn't in the
 * document title (which becomes a PDF's file name), and the window is kept out of screen
 * captures meanwhile.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'

import { emergencyKitHtml, type KitImportedKey, type KitLabels } from './emergencyKitModel'
import * as secrets from '../../services/secrets'
import { getWalletService } from '../../hooks/useWalletService'
import { holdContentProtection } from '../../utils/contentProtection'

/** How long an unanswered print window may keep the kit in the page before it is cleared anyway. */
const FALLBACK_CLEAR_MS = 5 * 60_000

/** A QR code as SVG markup, black on white so it scans from paper. */
export function qrSvgMarkup(value: string, size = 256): string {
  return renderToStaticMarkup(<QRCodeSVG value={value} size={size} level="M" bgColor="#ffffff" fgColor="#000000" marginSize={1} />)
}

/**
 * Prints an HTML document from a hidden frame and removes it afterwards. Resolves once the frame
 * is gone (after printing, cancelling, or the fallback); rejects when printing can't start.
 */
export function printInHiddenFrame(html: string, host: Document = document): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = host.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.setAttribute('tabindex', '-1')
    frame.setAttribute('title', '')
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', opacity: '0', pointerEvents: 'none' })
    host.body.appendChild(frame)
    let finished = false
    let fallback: ReturnType<typeof setTimeout> | undefined
    const clear = () => {
      if (finished) return
      finished = true
      if (fallback) clearTimeout(fallback)
      // Empty the frame before removing it, so the kit doesn't linger in a detached document.
      try { const doc = frame.contentDocument; if (doc) { doc.open(); doc.write(''); doc.close() } } catch { /* already gone */ }
      frame.remove()
      resolve()
    }
    try {
      const view = frame.contentWindow
      const doc = frame.contentDocument
      if (!view || !doc) throw new Error('print frame unavailable')
      doc.open(); doc.write(html); doc.close()
      view.addEventListener('afterprint', () => setTimeout(clear, 0), { once: true })
      // A moment for the page to lay out (everything is inline: no fonts or images to fetch).
      setTimeout(() => {
        try { view.focus(); view.print() } catch (problem) { clear(); reject(problem); return }
        if (!finished) fallback = setTimeout(clear, FALLBACK_CLEAR_MS)
      }, 60)
    } catch (problem) {
      clear()
      reject(problem)
    }
  })
}

export type KitRequest =
  | { kind: 'phrase'; phrase: string }
  | { kind: 'share'; share: string; index: number; total: number }

/**
 * Wallets first opened with a private key and kept beside this phrase's profiles: their keys go
 * on the phrase's kit too, the offline copy beside the one in the phrase's message box.
 */
function importedKeysForKit(): KitImportedKey[] {
  const keys = secrets.getImportedKeys()
  const manager = getWalletService().getSnapshot().managers?.walletManager as any
  const names = new Map<string, string>((manager?.profileState?.imported ?? []).map((p: any) => [p.identityKey, p.name]))
  return Object.entries(keys).map(([identityKey, keyHex]) => ({ identityKey, keyHex, name: names.get(identityKey) || '' }))
}

/** The kit's labels in the reader's language. */
function useKitLabels() {
  const { t, i18n } = useTranslation()
  return useCallback((request: KitRequest, created: string): KitLabels => {
    const share = request.kind === 'share'
    const n = share ? request.index + 1 : 0
    const total = share ? request.total : 0
    return {
      documentTitle: share ? t('sec_kit_doc_title_share', { n }) : t('sec_kit_doc_title'),
      title: t('sec_kit_title'),
      subtitle: share ? t('sec_kit_subtitle_share', { n, total }) : t('sec_kit_subtitle_phrase'),
      created: t('sec_kit_created', { date: created }),
      walletName: t('sec_kit_wallet_name'),
      identityKey: t('sec_kit_identity_key'),
      identityHint: t('sec_kit_identity_hint'),
      identityQr: t('sec_kit_identity_qr'),
      secretHeading: share ? t('sec_kit_share_heading', { n, total }) : t('sec_kit_phrase_heading'),
      secretHint: share ? t('sec_kit_share_hint') : t('sec_kit_phrase_hint'),
      shareQr: share ? t('sec_kit_share_qr') : undefined,
      restoreHeading: t('sec_kit_restore_heading'),
      restoreBody: share ? t('sec_kit_restore_share') : t('sec_kit_restore_phrase'),
      whereHeading: t('sec_kit_where_heading'),
      whereTips: share ? [t('sec_kit_where_share'), t('sec_kit_where_safe'), t('sec_kit_where_digital')] : [t('sec_kit_where_safe'), t('sec_kit_where_trusted'), t('sec_kit_where_digital')],
      storeTitle: t('sec_kit_store_title'),
      storeBody: share ? t('sec_kit_store_body_share') : t('sec_kit_store_body_phrase'),
      importedHeading: t('sec_kit_imported_heading'),
      importedHint: t('sec_kit_imported_hint'),
    }
  }, [t, i18n.language]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Prints the emergency kit for the recovery phrase or one backup share. `printing` is true while
 * the print window is open, so the button can say so and not open a second one.
 */
export function useEmergencyKit({ walletName, identityKey }: { walletName: string; identityKey: string }) {
  const { i18n } = useTranslation()
  const labelsFor = useKitLabels()
  const [printing, setPrinting] = useState(false)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const print = useCallback(async (request: KitRequest): Promise<void> => {
    if (busy.current) return
    busy.current = true
    setPrinting(true)
    // Out of screenshots and screen sharing while the kit exists.
    const release = holdContentProtection()
    try {
      let created: string
      try { created = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' }).format(new Date()) } catch { created = new Date().toDateString() }
      const html = emergencyKitHtml({
        lang: i18n.language || 'en',
        dir: i18n.dir?.(i18n.language) === 'rtl' ? 'rtl' : 'ltr',
        labels: labelsFor(request, created),
        walletName,
        identityKey,
        identityQrSvg: identityKey ? qrSvgMarkup(identityKey, 192) : '',
        secret: request.kind === 'phrase'
          ? { kind: 'phrase', phrase: request.phrase, importedKeys: importedKeysForKit() }
          : { kind: 'share', share: request.share, index: request.index, total: request.total, qrSvg: qrSvgMarkup(request.share) },
      })
      await printInHiddenFrame(html)
    } finally {
      release()
      busy.current = false
      if (mounted.current) setPrinting(false)
    }
  }, [i18n, labelsFor, walletName, identityKey])

  return { print, printing }
}
