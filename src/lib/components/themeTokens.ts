/**
 * Colour tokens for BSV Desktop, kept in step with BSV Browser's palette
 * (`@bsv/expo-wallet-toolbox` core/theme/tokens.ts on its `ux` branch): a true
 * neutral ramp with no blue cast, near-black/near-white ink, one blue for
 * links, focus and selection, and status colours tuned for WCAG 2.2 AA.
 *
 * Use these through the MUI theme (`theme.tokens.*`, or the palette fields
 * they feed) instead of hex literals, so every surface follows light and dark
 * mode.
 *
 * INVARIANT: these pairs must stay readable (WCAG AA, 4.5:1 for text):
 *   - `accent` and `textOnAccent` (filled button and its label)
 *   - `textPrimary` / `textSecondary` / `textTertiary` on `canvasBase`,
 *     `surfaceRaised` and `backgroundElevated`
 *   - `success` / `error` / `warning` / `info` as text on `surfaceRaised`
 * The light theme inverts the dark one, so change BOTH objects together.
 * `test/themeContrast.test.ts` checks these pairs.
 */

export const lightColorTokens = {
  // Accent: near-black filled buttons with white text. Inverts in dark.
  accent: '#111111',
  accentSecondary: '#222222',
  textOnAccent: '#FFFFFF',

  // Backgrounds: the canvas sits a step under the cards on it.
  canvasTop: '#EDEDED',
  canvasBase: '#F6F6F6',
  // The app sidebar: a shade under the page, so the split reads without a line (as Raycast, macOS).
  sidebar: '#EDEDED',
  surfaceRaised: '#FFFFFF',
  surfaceRaisedBorder: '#E5E5E5',
  surfaceRaisedPressed: '#F0F0F0',
  backgroundElevated: '#FFFFFF',
  surfaceSunken: 'rgba(17, 17, 17, 0.045)',
  surfaceSunkenBorder: 'rgba(17, 17, 17, 0.06)',
  sheetTop: '#FCFCFC',
  sheetBase: '#F5F5F5',
  scrim: 'rgba(0, 0, 0, 0.38)',

  // Text: one ink stepped down by alpha. Secondary and tertiary clear 4.5:1 on
  // every light surface. Disabled ink is exempt from AA.
  textPrimary: '#111111',
  textSecondary: 'rgba(17, 17, 17, 0.68)',
  textTertiary: 'rgba(17, 17, 17, 0.61)',
  textDisabled: 'rgba(17, 17, 17, 0.38)',

  // Lines and fills
  separator: 'rgba(17, 17, 17, 0.12)',
  separatorOpaque: '#E5E5E5',
  hairline: 'rgba(17, 17, 17, 0.06)',
  // Borders of form controls and other UI that must be seen (1.4.11, 3:1).
  controlBorder: 'rgba(17, 17, 17, 0.56)',
  fill: 'rgba(17, 17, 17, 0.09)',
  fillSecondary: 'rgba(17, 17, 17, 0.07)',
  fillTertiary: 'rgba(17, 17, 17, 0.05)',

  // Status: darker than the iOS tints so they pass 4.5:1 as text on white, and
  // white text on them passes too.
  success: '#16804F',
  successStrong: '#1E9E62',
  // Browser uses #178A5C, which is 4.35:1 on white; darkened here to pass AA.
  successAmount: '#147D53',
  error: '#D70015',
  warning: '#B25000',
  // The one blue: links, focus, selection, progress. 5.6:1 on white.
  info: '#0C69B6',

  // Desktop-only
  focusRing: '#0C69B6',
  selection: 'rgba(12, 105, 182, 0.22)',
  scrollbar: '#C4C4C4',

  // Permission kinds
  permissionProtocol: '#16804F',
  permissionBasket: '#16804F',
  permissionIdentity: '#0C69B6',
  permissionSpending: '#B25000',
} as const;

export type ColorTokens = { [K in keyof typeof lightColorTokens]: string };

export const darkColorTokens: ColorTokens = {
  accent: '#FFFFFF',
  accentSecondary: '#E8E8E8',
  textOnAccent: '#0F0F0F',

  // The canvas is the darkest thing on screen; surfaces are lifted out of it.
  canvasTop: '#141414',
  canvasBase: '#0F0F0F',
  sidebar: '#080808',
  surfaceRaised: '#1B1B1B',
  surfaceRaisedBorder: 'rgba(255, 255, 255, 0.08)',
  surfaceRaisedPressed: '#232323',
  backgroundElevated: '#232323',
  surfaceSunken: 'rgba(255, 255, 255, 0.05)',
  surfaceSunkenBorder: 'rgba(255, 255, 255, 0.07)',
  sheetTop: '#171717',
  sheetBase: '#121212',
  scrim: 'rgba(0, 0, 0, 0.62)',

  textPrimary: '#F5F5F5',
  textSecondary: 'rgba(245, 245, 245, 0.6)',
  textTertiary: 'rgba(245, 245, 245, 0.52)',
  textDisabled: 'rgba(245, 245, 245, 0.32)',

  separator: 'rgba(255, 255, 255, 0.11)',
  separatorOpaque: '#2A2A2A',
  hairline: 'rgba(255, 255, 255, 0.06)',
  controlBorder: 'rgba(255, 255, 255, 0.42)',
  fill: 'rgba(255, 255, 255, 0.1)',
  fillSecondary: 'rgba(255, 255, 255, 0.08)',
  fillTertiary: 'rgba(255, 255, 255, 0.06)',

  success: '#34C77B',
  successStrong: '#34C77B',
  successAmount: '#4BD592',
  error: '#FF453A',
  warning: '#FF9F0A',
  info: '#45A7F7',

  focusRing: '#45A7F7',
  selection: 'rgba(69, 167, 247, 0.3)',
  scrollbar: '#3A3A3A',

  permissionProtocol: '#34C77B',
  permissionBasket: '#34C77B',
  permissionIdentity: '#45A7F7',
  permissionSpending: '#FF9F0A',
};

export const colorTokens: Record<'light' | 'dark', ColorTokens> = {
  light: lightColorTokens,
  dark: darkColorTokens,
};
