/**
 * Currency marks, as BitcoinSV Wallet draws them (src/ui/BsvMark.tsx, src/ui/Flag.tsx there):
 * the BitcoinSV mark (gold disc, white ₿) for BSV, the same gold disc wearing an S for satoshis,
 * and round country flags for fiat. Decorative: the currency's name is always written beside it.
 *
 * Flags from flag-icons (flags/1x1, MIT, (c) 2013 Panayiotis Lipiridis), as bundled in that app.
 */
import { Box, type SxProps, type Theme } from '@mui/material'

const DISC = "M2496,1149c56,688-457,1292-1145,1347c-67,5-135,5-203,0C543,2448,52,1957,4,1351C-52,663,461,59,1149,4 c67-5,135-5,203,0C1957,52,2448,543,2496,1149z"
const GLYPH = "M1608,1206c74-51,125-109,125-217c0-172-172-253-276-264c-9-1-32-2-32-2V558h-170l1,165h-114V559H969v163 c-30,1-213,1-213,1v146c0,0,46,0,60,0c57,0,84,36,84,61v9v630c-1,22-17,39-39,41c-26,1-65,0-65,0l-33,166h208v166h173v-166h114 v166h169v-166c0,0,9,0,12,0c196,0,366-116,369-303c2-154-129-243-199-268L1608,1206z M1143,1131V880c23,0,109,0,160,0 c5,0,9,1,13,1c70,3,113,31,136,64c14,20,22,44,22,68c0,17-3,34-9,50c-5,14-12,27-22,39c-8,10-16,18-26,25c-26,19-63,32-114,35 c-1,0-158,1-161,0v-31H1143z M1526,1502c-5,15-13,29-23,42c-8,11-18,19-29,27c-28,20-67,36-124,38c-1,0-205,1-207,1v-305 c25,0,151,1,206,1c5,0,9,1,15,1c75,4,122,33,147,70c15,22,24,47,25,74c-2,18-5,36-10,53l0,0V1502z"
const FLAGS: Record<string, string> = {
  USD: "<svg xmlns=\"http://www.w3.org/2000/svg\" id=\"flag-icons-us\" viewBox=\"0 0 512 512\">  <path fill=\"#bd3d44\" d=\"M0 0h512v512H0\"/>  <path stroke=\"#fff\" stroke-width=\"40\" d=\"M0 58h512M0 137h512M0 216h512M0 295h512M0 374h512M0 453h512\"/>  <path fill=\"#192f5d\" d=\"M0 0h390v275H0z\"/>  <marker id=\"us-a\" markerHeight=\"30\" markerWidth=\"30\">    <path fill=\"#fff\" d=\"m15 0 9.3 28.6L0 11h30L5.7 28.6\"/>  </marker>  <path fill=\"none\" marker-mid=\"url(#us-a)\" d=\"m0 0 18 11h65 65 65 65 66L51 39h65 65 65 65L18 66h65 65 65 65 66L51 94h65 65 65 65L18 121h65 65 65 65 66L51 149h65 65 65 65L18 177h65 65 65 65 66L51 205h65 65 65 65L18 232h65 65 65 65 66z\"/></svg>",
  EUR: "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" id=\"flag-icons-eu\" viewBox=\"0 0 512 512\">  <defs>    <g id=\"eu-d\">      <g id=\"eu-b\">        <path id=\"eu-a\" d=\"m0-1-.3 1 .5.1z\"/>        <use xlink:href=\"#eu-a\" transform=\"scale(-1 1)\"/>      </g>      <g id=\"eu-c\">        <use xlink:href=\"#eu-b\" transform=\"rotate(72)\"/>        <use xlink:href=\"#eu-b\" transform=\"rotate(144)\"/>      </g>      <use xlink:href=\"#eu-c\" transform=\"scale(-1 1)\"/>    </g>  </defs>  <path fill=\"#039\" d=\"M0 0h512v512H0z\"/>  <g fill=\"#fc0\" transform=\"translate(256 258.4)scale(25.28395)\">    <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" y=\"-6\"/>    <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" y=\"6\"/>    <g id=\"eu-e\">      <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" x=\"-6\"/>      <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" transform=\"rotate(-144 -2.3 -2.1)\"/>      <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" transform=\"rotate(144 -2.1 -2.3)\"/>      <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" transform=\"rotate(72 -4.7 -2)\"/>      <use xlink:href=\"#eu-d\" width=\"100%\" height=\"100%\" transform=\"rotate(72 -5 .5)\"/>    </g>    <use xlink:href=\"#eu-e\" width=\"100%\" height=\"100%\" transform=\"scale(-1 1)\"/>  </g></svg>",
  GBP: "<svg xmlns=\"http://www.w3.org/2000/svg\" id=\"flag-icons-gb\" viewBox=\"0 0 512 512\">  <path fill=\"#012169\" d=\"M0 0h512v512H0z\"/>  <path fill=\"#FFF\" d=\"M512 0v64L322 256l190 187v69h-67L254 324 68 512H0v-68l186-187L0 74V0h62l192 188L440 0z\"/>  <path fill=\"#C8102E\" d=\"m184 324 11 34L42 512H0v-3zm124-12 54 8 150 147v45zM512 0 320 196l-4-44L466 0zM0 1l193 189-59-8L0 49z\"/>  <path fill=\"#FFF\" d=\"M176 0v512h160V0zM0 176v160h512V176z\"/>  <path fill=\"#C8102E\" d=\"M0 208v96h512v-96zM208 0v512h96V0z\"/></svg>",
}

export function CurrencyIcon({ code, size = 20, sx }: { code: string; size?: number; sx?: SxProps<Theme> }) {
  const upper = (code || 'BSV').toUpperCase()
  const ring = { width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'inline-block', position: 'relative', overflow: 'hidden', verticalAlign: 'middle' } as const
  if (upper === 'SATS') return <Box component="span" aria-hidden="true" sx={[{ ...ring, bgcolor: '#EAB300', color: '#FFFFFF', display: 'inline-grid', placeItems: 'center', fontWeight: 800, fontSize: size * 0.58, lineHeight: 1 }, ...(Array.isArray(sx) ? sx : [sx])]}>S</Box>
  const flag = FLAGS[upper]
  if (flag) return <Box component="span" aria-hidden="true" sx={[{ ...ring, '& svg': { width: '100%', height: '100%', display: 'block' }, '&::after': { content: '""', position: 'absolute', inset: 0, borderRadius: '50%', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)' } }, ...(Array.isArray(sx) ? sx : [sx])]} dangerouslySetInnerHTML={{ __html: flag }} />
  return <Box component="span" aria-hidden="true" sx={[{ ...ring, overflow: 'visible' }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <svg width={size} height={size} viewBox="0 0 2500 2500" style={{ display: 'block' }}><path fill="#EAB300" d={DISC} /><path fill="#FFFFFF" d={GLYPH} /></svg>
  </Box>
}

/** A currency's name in the reader's language ("US Dollar", "Euro"); satoshis and BSV by their own names. */
export const currencyName = (code: string, locale?: string) => {
  if (code === 'SATS') return 'Sats'
  if (code === 'BSV') return 'BSV'
  try { return new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'currency' }).of(code) ?? code } catch { return code }
}
