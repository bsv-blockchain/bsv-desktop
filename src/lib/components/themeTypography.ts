/**
 * Type for BSV Desktop, kept in step with BSV Browser (`@bsv/expo-wallet-toolbox`
 * core/theme/tokens.ts `typography`): the platform system font, the iOS type scale
 * (13 · 15 · 17 · 22 · 28 · 34, about a 1.25 ratio anchored on 17px body), three
 * weights only (400 regular, 600 semibold, 700 bold), and default tracking. The
 * system font carries its own optical tracking per size, so headings are not
 * squeezed with negative letter-spacing; only `display` tightens, as in the browser.
 *
 * Sizes are rem (16px root) so they follow the user's font-size setting (WCAG 1.4.4);
 * line heights are unitless so they scale with the text.
 *
 * Desktop difference: multi-line reading text (`body`, `subhead`) gets 2px more
 * leading than iOS, because desktop lines run much longer than a phone's.
 */

/** The platform UI font: SF Pro on Apple, Segoe UI on Windows, Roboto/Ubuntu on Linux. */
export const fontSans = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, "Helvetica Neue", Arial, sans-serif'
/** Keys, hashes, URLs and logs (the browser uses Menlo / monospace). */
export const fontMono = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace'

const rem = (px: number) => `${px / 16}rem`
const style = (px: number, lineHeightPx: number, fontWeight: 400 | 600 | 700, letterSpacing?: string) => ({
  fontSize: rem(px),
  lineHeight: +(lineHeightPx / px).toFixed(4),
  fontWeight,
  ...(letterSpacing ? { letterSpacing } : {}),
})

/** The browser's named styles, at the browser's sizes. */
export const typeScale = {
  /** One focal figure per screen (an amount): 44/52 bold, tightened. */
  display: style(44, 52, 700, '-0.5px'),
  largeTitle: style(34, 41, 700),
  title1: style(28, 34, 700),
  title2: style(22, 28, 700),
  title3: style(20, 25, 600),
  headline: style(17, 22, 600),
  body: style(17, 24, 400),
  callout: style(16, 21, 400),
  subhead: style(15, 22, 400),
  footnote: style(13, 18, 400),
  caption1: style(12, 16, 400),
  caption2: style(11, 13, 400),
  /** Section title over a group: sentence case, never capitals. */
  sectionHeader: style(15, 20, 600, '-0.1px'),
} as const

/** Text width (px) a toast line can hold; see Toasts.tsx and PaymentToasts. */
export const TOAST_LINE_PX = 280
