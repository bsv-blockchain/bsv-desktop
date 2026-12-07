/**
 * Clipboard awareness on the Send form, after Raycast: when the recipient field is focused and
 * empty, the clipboard is read once. If it holds something Payments can pay (a BSV address, an
 * identity key or a payment link, by the page's own parsing), the form offers to paste it.
 *
 * It is only an offer: nothing is filled in until the person chooses it, the clipboard is never
 * read in the background, and the same value is offered once per session.
 */

/** Values already offered in this session. */
const offered = new Set<string>()

/** Longest text worth offering (payment links are short; anything bigger isn't a recipient). */
const MAX_LENGTH = 600

/**
 * The value to offer from the clipboard's text, or null. `parse` is the page's recipient parsing
 * (it throws for anything that isn't payable). Face-to-face codes are left to the scanner.
 */
export function clipboardOfferFrom(text: string | null | undefined, parse: (value: string) => unknown, seen: ReadonlySet<string> = offered): string | null {
  const value = (text ?? '').trim()
  if (!value || value.length > MAX_LENGTH || /\s/.test(value) || seen.has(value)) return null
  try { parse(value) } catch { return null }
  return value
}

/** Reads the clipboard once and returns a value to offer. A clipboard that can't be read offers nothing. */
export async function readClipboardOffer(parse: (value: string) => unknown): Promise<string | null> {
  let text: string
  try { text = await navigator.clipboard.readText() } catch { return null }
  const value = clipboardOfferFrom(text, parse)
  if (value) offered.add(value)
  return value
}
