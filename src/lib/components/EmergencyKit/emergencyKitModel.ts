/**
 * The emergency kit's page (after 1Password's Emergency Kit): one printable sheet for the
 * recovery phrase, or for one backup share. Title, wallet name, identity key (short, in full and
 * as a QR code), the phrase in numbered boxes or the share and its QR code, the date, where to
 * keep it, and a "Store safely" notice.
 *
 * Pure: it only builds the page's HTML from what it is given (the QR codes arrive as SVG markup,
 * the words already translated), so it is tested directly (test/emergencyKit.test.ts). Nothing
 * here keeps, logs or sends the secret.
 */

/** A wallet first opened with a private key, kept beside the phrase's profiles. */
export type KitImportedKey = { name: string; identityKey: string; keyHex: string }

export type KitSecret =
  | { kind: 'phrase'; phrase: string; importedKeys?: KitImportedKey[] }
  | { kind: 'share'; share: string; index: number; total: number; qrSvg: string }

/** Every visible word on the page, in the reader's language. */
export interface KitLabels {
  documentTitle: string
  title: string
  subtitle: string
  created: string
  walletName: string
  identityKey: string
  identityHint: string
  identityQr: string
  secretHeading: string
  secretHint: string
  shareQr?: string
  restoreHeading: string
  restoreBody: string
  whereHeading: string
  whereTips: string[]
  storeTitle: string
  storeBody: string
  /** heading and hint over wallets opened with a private key (phrase kits that have any) */
  importedHeading?: string
  importedHint?: string
}

export interface KitInput {
  /** the UI language (lang attribute) and its direction */
  lang: string
  dir: 'ltr' | 'rtl'
  labels: KitLabels
  walletName: string
  identityKey: string
  /** the identity key as a QR code, SVG markup; empty to leave it out */
  identityQrSvg: string
  secret: KitSecret
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Text made safe to place in HTML, in content or in an attribute. */
export function escapeHtml(value: string): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ESCAPES[char])
}

/** A long key shortened for reading aloud or comparing at a glance: "02a1b2c3…e5f6a7b8". */
export function shortIdentityKey(key: string): string {
  const trimmed = (key || '').trim()
  return trimmed.length > 20 ? `${trimmed.slice(0, 8)}…${trimmed.slice(-8)}` : trimmed
}

/** The phrase as numbered words, in order (1-based). */
export function phraseBoxes(phrase: string): { n: number; word: string }[] {
  return phrase.trim().toLowerCase().split(/\s+/).filter(Boolean).map((word, index) => ({ n: index + 1, word }))
}

/** Only SVG markup from our own QR renderer goes in as markup; anything else is left out. */
export function safeSvg(markup: string): string {
  const svg = (markup || '').trim()
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>$/i.test(svg)) return ''
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(svg)) return ''
  return svg
}

/** Black on white, one page, nothing that needs colour to be read. */
const STYLE = `
  @page { size: auto; margin: 14mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font: 11pt/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 22pt; line-height: 1.1; margin: 0; }
  .subtitle { margin: 4px 0 0; font-size: 12pt; }
  .created { margin: 0; font-size: 10pt; white-space: nowrap; }
  .facts { display: flex; gap: 16px; align-items: flex-start; margin-bottom: 16px; }
  .facts dl { flex: 1; margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; }
  .facts dt { font-weight: 600; }
  .facts dd { margin: 0; overflow-wrap: anywhere; }
  .key-full { display: block; font-size: 8pt; color: #333; margin-top: 2px; }
  .hint { font-size: 9pt; color: #333; margin: 2px 0 0; }
  .qr { flex-shrink: 0; text-align: center; font-size: 8pt; }
  .qr svg { display: block; width: 26mm; height: 26mm; margin: 0 auto 2px; }
  section { break-inside: avoid; page-break-inside: avoid; margin-bottom: 14px; }
  h2 { font-size: 13pt; margin: 0 0 6px; }
  ol.words { list-style: none; padding: 0; margin: 8px 0 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  ol.words li { display: flex; align-items: baseline; gap: 8px; border: 1.5px solid #111; border-radius: 6px; padding: 7px 10px; min-height: 34px; }
  ol.words .n { font-size: 9pt; color: #333; min-width: 1.6em; text-align: end; }
  ol.words .word { font-size: 13pt; font-weight: 600; letter-spacing: 0.02em; }
  .share { display: flex; gap: 16px; align-items: center; border: 1.5px solid #111; border-radius: 6px; padding: 10px 12px; margin-top: 8px; }
  .share .code { flex: 1; font-size: 10pt; overflow-wrap: anywhere; }
  .share svg { width: 40mm; height: 40mm; flex-shrink: 0; }
  ul.tips { margin: 4px 0 0; padding-inline-start: 18px; }
  ul.tips li { margin-bottom: 3px; }
  .notice { border: 2.5px solid #111; border-radius: 8px; padding: 10px 14px; }
  .notice h2 { display: flex; align-items: center; gap: 8px; }
  .notice p { margin: 0; }
`

/** The kit as one HTML document, ready for a hidden frame to print. */
export function emergencyKitHtml(input: KitInput): string {
  const { labels, secret } = input
  const e = escapeHtml
  const identityQr = safeSvg(input.identityQrSvg)
  // Wallets opened with a private key: each private key, in full, under its name.
  const imported = secret.kind === 'phrase' ? secret.importedKeys ?? [] : []
  const importedBlock = imported.length
    ? `<section>
  <h2>${e(labels.importedHeading ?? '')}</h2>
  <p class="hint">${e(labels.importedHint ?? '')}</p>
  ${imported.map(k => `<p><strong>${e(k.name)}</strong> <span class="mono">${e(shortIdentityKey(k.identityKey))}</span></p><p class="code mono" lang="en">${e(k.keyHex)}</p>`).join('')}
</section>
`
    : ''
  const secretBlock = secret.kind === 'phrase'
    ? `<ol class="words" lang="en">${phraseBoxes(secret.phrase).map(({ n, word }) => `<li><span class="n">${n}</span><span class="word mono">${e(word)}</span></li>`).join('')}</ol>`
    : `<div class="share"><p class="code mono" lang="en">${e(secret.share.trim())}</p>${safeSvg(secret.qrSvg) ? `<div class="qr">${safeSvg(secret.qrSvg)}${labels.shareQr ? `<div>${e(labels.shareQr)}</div>` : ''}</div>` : ''}</div>`
  return `<!doctype html>
<html lang="${e(input.lang)}" dir="${input.dir === 'rtl' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<title>${e(labels.documentTitle)}</title>
<style>${STYLE}</style>
</head>
<body>
<header>
  <div>
    <h1>${e(labels.title)}</h1>
    <p class="subtitle">${e(labels.subtitle)}</p>
  </div>
  <p class="created">${e(labels.created)}</p>
</header>
<div class="facts">
  <dl>
    <dt>${e(labels.walletName)}</dt><dd>${e(input.walletName)}</dd>
    <dt>${e(labels.identityKey)}</dt><dd><span class="mono">${e(shortIdentityKey(input.identityKey))}</span><span class="key-full mono">${e(input.identityKey)}</span><p class="hint">${e(labels.identityHint)}</p></dd>
  </dl>
  ${identityQr ? `<div class="qr">${identityQr}<div>${e(labels.identityQr)}</div></div>` : ''}
</div>
<section>
  <h2>${e(labels.secretHeading)}</h2>
  <p class="hint">${e(labels.secretHint)}</p>
  ${secretBlock}
</section>
${importedBlock}<section>
  <h2>${e(labels.restoreHeading)}</h2>
  <p>${e(labels.restoreBody)}</p>
</section>
<section>
  <h2>${e(labels.whereHeading)}</h2>
  <ul class="tips">${labels.whereTips.map(tip => `<li>${e(tip)}</li>`).join('')}</ul>
</section>
<section class="notice" role="note">
  <h2><span aria-hidden="true">&#9888;</span> ${e(labels.storeTitle)}</h2>
  <p>${e(labels.storeBody)}</p>
</section>
</body>
</html>`
}
