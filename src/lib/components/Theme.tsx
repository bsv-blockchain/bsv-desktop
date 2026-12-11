import React, { ReactNode, useContext, useMemo } from 'react';
import {
  ThemeProvider,
  createTheme,
  CssBaseline,
  PaletteMode,
  StyledEngineProvider,
  useMediaQuery,
  alpha,
} from '@mui/material';
import { WalletContext } from '../WalletContext';
import { CSSProperties } from 'react';
import { colorTokens } from './themeTokens';
import { fontMono, fontSans, typeScale } from './themeTypography';
import { AlertCircleOutlineIcon, CheckmarkCircleOutlineIcon, ChevronDownIcon, CloseCircleIcon, CloseIcon, InformationCircleOutlineIcon, WarningOutlineIcon } from './icons';

/* --------------------------------------------------------------------
 *                         Theme Type Augmentation
 * ------------------------------------------------------------------ */
declare module '@mui/material/styles' {
  interface Theme {
    templates: {
      page_wrap: {
        maxWidth: string;
        margin: string;
        boxSizing: string;
        padding: string | number;
      };
      subheading: {
        textTransform: string;
        letterSpacing: string;
        fontWeight: string;
      };
      boxOfChips: {
        display: string;
        justifyContent: string;
        flexWrap: string;
        gap: string | number;
      };
      chip: (props: { size: number; backgroundColor?: string }) => {
        height: string | number;
        minHeight: string | number;
        backgroundColor: string;
        borderRadius: string;
        padding: string | number;
        margin: string | number;
      };
      chipLabel: CSSProperties;
      chipLabelTitle: (props: { size: number }) => {
        fontSize: string | number;
        fontWeight: string;
      };
      chipLabelSubtitle: {
        fontSize: string;
        opacity: number;
      };
      chipContainer: {
        position: string;
        display: string;
        alignItems: string;
      };
    };
  }

  interface ThemeOptions {
    templates?: {
      page_wrap?: {
        maxWidth?: string;
        margin?: string;
        boxSizing?: string;
        padding?: string | number;
      };
      subheading?: {
        textTransform?: string;
        letterSpacing?: string;
        fontWeight?: string;
      };
      boxOfChips?: {
        display?: string;
        justifyContent?: string;
        flexWrap?: string;
        gap?: string | number;
      };
      chip?: (props: { size: number; backgroundColor?: string }) => {
        height?: string | number;
        minHeight?: string | number;
        backgroundColor?: string;
        borderRadius?: string;
        padding?: string | number;
        margin?: string | number;
      };
      chipLabel?: CSSProperties;
      chipLabelTitle?: (props: { size: number }) => {
        fontSize?: string | number;
        fontWeight?: string;
      };
      chipLabelSubtitle?: {
        fontSize?: string;
        opacity?: number;
      };
      chipContainer?: {
        position?: string;
        display?: string;
        alignItems?: string;
      };
    };
  }
}

/* --------------------------------------------------------------------
 *                                Props
 * ------------------------------------------------------------------ */
interface ThemeProps {
  children: ReactNode;
}

/* --------------------------------------------------------------------
 *                          createAppTheme
 * The one theme for every surface (the app, the vault gate, permission
 * prompts), so colour and type never drift between them.
 * ------------------------------------------------------------------ */
export function createAppTheme(mode: PaletteMode) {
  const t = colorTokens[mode];
  const ty = typeScale;
  return createTheme({
    tokens: t,
    fonts: { sans: fontSans, mono: fontMono },
    approvals: {
      protocol: t.permissionProtocol,
      basket: t.permissionBasket,
      identity: t.permissionIdentity,
      renewal: t.permissionSpending,
    },
    palette: {
      mode,
      // MUI picks button text by contrast. 4.5 makes it pick text that
      // passes WCAG AA on every filled colour, not MUI's default 3:1.
      contrastThreshold: 4.5,
      primary: { main: t.accent, contrastText: t.textOnAccent },
      secondary: { main: t.accentSecondary, contrastText: t.textOnAccent },
      background: { default: t.canvasBase, paper: t.surfaceRaised },
      text: { primary: t.textPrimary, secondary: t.textSecondary, disabled: t.textDisabled },
      divider: t.separator,
      success: { main: t.success },
      error: { main: t.error },
      warning: { main: t.warning },
      info: { main: t.info },
      action: {
        hover: t.fillTertiary,
        selected: t.fill,
        focus: t.fill,
        disabled: t.textDisabled,
        disabledBackground: t.fillSecondary,
      },
    },
    // BSV Browser's type scale (see themeTypography.ts). MUI variant → browser style:
    typography: {
      fontFamily: fontSans,
      htmlFontSize: 16,
      fontWeightLight: 400,
      fontWeightRegular: 400,
      fontWeightMedium: 600,
      fontWeightBold: 700,
      // Headings balance their lines (no one-word last line), as BSV Browser's BalancedText does;
      // body text avoids a lone last word.
      display: { ...ty.display, textWrap: 'balance' },
      h1: { ...ty.largeTitle, textWrap: 'balance' },
      h2: { ...ty.title1, textWrap: 'balance' },
      h3: { ...ty.title2, textWrap: 'balance' },
      h4: { ...ty.title3, textWrap: 'balance' },
      h5: { ...ty.headline, textWrap: 'balance' },
      h6: { ...ty.subhead, fontWeight: 600, textWrap: 'balance' },
      subtitle1: ty.headline,
      subtitle2: { ...ty.subhead, fontWeight: 600 },
      body1: { ...ty.body, textWrap: 'pretty' },
      body2: { ...ty.subhead, textWrap: 'pretty' },
      caption: ty.footnote,
      button: { ...ty.subhead, lineHeight: 20 / 15, fontWeight: 600, textTransform: 'none' },
      // Section titles over a group: sentence case, never forced to capitals.
      overline: { ...ty.sectionHeader, textTransform: 'none' },
    },
    components: {
      MuiCssBaseline: { styleOverrides: {
        body: { backgroundImage: 'none', textRendering: 'optimizeLegibility' },
        '*': { scrollbarWidth: 'thin', scrollbarColor: `${t.scrollbar} transparent` },
        'code, kbd, samp, pre': { fontFamily: fontMono },
        // Focus ring in the one blue: at least 3:1 against every surface in
        // both modes (WCAG 2.4.7 / 2.4.13 / 1.4.11).
        '*:focus-visible': { outline: `3px solid ${t.focusRing}`, outlineOffset: 3 },
        // The shell moves focus to the page heading (or main) on route change for screen
        // readers; they aren't controls, so no ring there. Interactive elements keep theirs.
        ':is(h1, h2, h3, h4, h5, h6, main)[tabindex="-1"]:focus': { outline: 'none' },
        '::selection': { backgroundColor: t.selection },
        '@media (prefers-reduced-motion: reduce)': { '*, *::before, *::after': { animationDuration: '0.01ms !important', transitionDuration: '0.01ms !important' } },
      } },
      MuiTypography: { defaultProps: { variantMapping: { display: 'p' } } },
      // Buttons: 15/20 semibold (the browser's action text), 17/22 for the large
      // primary actions; padding on the 4px grid, 44px tall at medium and large.
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          // Side padding as BSV Browser's buttons (spacing.xl, 20px): room to breathe beside the
          // 10px corners. Text buttons keep less, but never so little that their hover and focus
          // highlight sits on the letters.
          root: { textTransform: 'none', borderRadius: 10, padding: '12px 20px', minHeight: 44 },
          sizeSmall: { ...ty.footnote, fontWeight: 600, padding: '6px 14px', minHeight: 32 },
          sizeLarge: { ...ty.headline, padding: '14px 24px', minHeight: 52 },
          // Text buttons get the same soft fill on hover.
          text: { padding: '12px 14px', '&:hover': { backgroundColor: t.fillTertiary } },
          textSizeSmall: { padding: '6px 10px' },
          textSizeLarge: { padding: '14px 18px' },
          // MUI pulls icons 4px into the padding; keep them inside it so both sides match. The gap
          // is logical (inline start/end), so it sits between icon and label in right-to-left
          // languages too: MUI's own margins are physical and the theme isn't flipped for RTL.
          startIcon: { marginLeft: 0, marginRight: 0, marginInlineEnd: 8 },
          endIcon: { marginLeft: 0, marginRight: 0, marginInlineStart: 8 },
          iconSizeSmall: { '&.MuiButton-startIcon': { marginLeft: 0, marginRight: 0, marginInlineEnd: 6 }, '&.MuiButton-endIcon': { marginLeft: 0, marginRight: 0, marginInlineStart: 6 } },
          // Secondary buttons are filled, not outlined (as BSV Browser and Raycast): a soft tonal
          // fill that deepens on hover and press. The label carries the meaning, so no edge is needed.
          outlined: {
            border: 0, padding: '12px 20px', backgroundColor: t.fillSecondary, color: t.textPrimary,
            '&:hover': { border: 0, backgroundColor: t.fill },
            '&:active': { backgroundColor: alpha(t.textPrimary, 0.14) },
            '&.Mui-disabled': { border: 0, backgroundColor: t.fillTertiary },
            '&.MuiButton-colorError': { color: t.error, backgroundColor: alpha(t.error, 0.1), '&:hover': { backgroundColor: alpha(t.error, 0.16) } },
            '&.MuiButton-colorSuccess': { color: t.success, backgroundColor: alpha(t.success, 0.1), '&:hover': { backgroundColor: alpha(t.success, 0.16) } },
            '&.MuiButton-colorWarning': { color: t.warning, backgroundColor: alpha(t.warning, 0.1), '&:hover': { backgroundColor: alpha(t.warning, 0.16) } },
            '&.MuiButton-colorInfo': { color: t.info, backgroundColor: alpha(t.info, 0.1), '&:hover': { backgroundColor: alpha(t.info, 0.16) } },
          },
          outlinedSizeSmall: { padding: '6px 14px' },
          outlinedSizeLarge: { padding: '14px 24px' },
        },
      },
      // Press feedback, as BSV Browser's PressableScale: a slight scale while pressed. Not for
      // wide rows (a full-width row shrinking reads as a glitch), and still under reduced motion.
      MuiButtonBase: { styleOverrides: { root: {
        '&.MuiButton-root, &.MuiIconButton-root, &.MuiToggleButton-root, &.MuiChip-clickable, &.MuiCardActionArea-root': {
          transition: 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms, border-color 150ms, color 150ms',
          '&:active:not(.Mui-disabled)': { transform: 'scale(0.97)' },
        },
        '@media (prefers-reduced-motion: reduce)': { '&:active:not(.Mui-disabled)': { transform: 'none !important' } },
      } } },
      MuiIconButton: { styleOverrides: { root: { borderRadius: 10 } } },
      // Toggle groups are segmented controls: one soft track, the chosen segment lifted onto it.
      MuiToggleButton: { styleOverrides: { root: {
        ...ty.subhead, fontWeight: 600, textTransform: 'none', padding: '8px 16px', minHeight: 40, border: 0, color: t.textSecondary,
        '&:hover': { backgroundColor: t.fillTertiary, color: t.textPrimary },
        '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: mode === 'dark' ? t.backgroundElevated : t.surfaceRaised, color: t.textPrimary, boxShadow: mode === 'dark' ? `0 0 0 1px ${t.surfaceRaisedBorder}` : '0 1px 2px rgba(0, 0, 0, 0.08), 0 1px 1px rgba(0, 0, 0, 0.04)' },
      }, sizeSmall: { padding: '6px 14px', minHeight: 36 }, sizeLarge: { padding: '12px 20px' } } },
      MuiToggleButtonGroup: { styleOverrides: {
        root: { backgroundColor: t.fillTertiary, borderRadius: 12, padding: 3, gap: 2 },
        grouped: { border: 0, borderRadius: '9px !important', margin: '0 !important' },
      } },
      // Surfaces are told apart by fill, not lines: no borders on papers, cards or drawers.
      MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' }, outlined: { border: 0 } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 18, border: 0, boxShadow: 'none' } } },
      MuiDrawer: { styleOverrides: { paperAnchorDockedLeft: { borderRight: 0 }, paperAnchorLeft: { borderRight: 0 } } },
      MuiBackdrop: { styleOverrides: { root: { '&:not(.MuiBackdrop-invisible)': { backgroundColor: t.scrim } } } },
      MuiLink: { defaultProps: { color: 'info.main', underline: 'always' }, styleOverrides: { root: { textUnderlineOffset: '0.18em' } } },
      // Fields: a soft fill and no edge (the fill shows where they are); a deeper fill on hover, and the
      // blue focus ring when active. Errors keep their red edge.
      MuiOutlinedInput: { styleOverrides: {
        root: {
          borderRadius: 10, backgroundColor: t.fillTertiary, transition: 'background-color 150ms',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent', transition: 'border-color 150ms', '&:dir(rtl)': { textAlign: 'right' } },
          '&:hover:not(.Mui-disabled):not(.Mui-error):not(.Mui-focused) .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
          '&:hover:not(.Mui-disabled):not(.Mui-focused)': { backgroundColor: t.fillSecondary },
          '&.Mui-focused': { backgroundColor: 'transparent' },
          '&.Mui-focused:not(.Mui-error) .MuiOutlinedInput-notchedOutline': { borderColor: t.focusRing, borderWidth: 2 },
          '&.Mui-disabled': { backgroundColor: alpha(t.textPrimary, 0.03) },
          // Selects are filled buttons, not fields: no outline at rest, on hover or after a click (a deeper
          // fill on hover instead); the focus ring only for keyboard focus.
          '&:has(> .MuiSelect-select)': {
            '& .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
            '&:hover:not(.Mui-disabled):not(.Mui-error):not(.Mui-focused) .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
            '&:hover:not(.Mui-disabled)': { backgroundColor: t.fillSecondary },
            '&.Mui-focused': { backgroundColor: t.fillTertiary },
            '&.Mui-focused:not(.Mui-error) .MuiOutlinedInput-notchedOutline': { borderColor: 'transparent' },
            '&:has(> .MuiSelect-select:focus-visible):not(.Mui-error) .MuiOutlinedInput-notchedOutline': { borderColor: t.focusRing, borderWidth: 2 },
          },
        },
        input: { padding: '14px 14px', '&::placeholder': { color: t.textSecondary, opacity: 1, letterSpacing: '0.01em' } },
      } },
      // The theme isn't flipped for right-to-left languages, and MUI places a field's label from
      // the left: there it would sit on the field's end (over its buttons). Mirror it, and the
      // outline's notch with it, so the label starts where the text does.
      MuiInputLabel: { styleOverrides: { root: { ...ty.body, lineHeight: 1.4375, '&.Mui-focused:not(.Mui-error)': { color: t.info },
        '&:dir(rtl)': { left: 'auto', right: 0, transformOrigin: 'top right' },
        '&:dir(rtl).MuiInputLabel-outlined': { transform: 'translate(-14px, 16px) scale(1)' },
        '&:dir(rtl).MuiInputLabel-outlined.MuiInputLabel-sizeSmall': { transform: 'translate(-14px, 9px) scale(1)' },
        '&:dir(rtl).MuiInputLabel-outlined.MuiInputLabel-shrink': { transform: 'translate(-14px, -9px) scale(0.75)' },
        '&:dir(rtl).MuiInputLabel-filled': { transform: 'translate(-12px, 16px) scale(1)' },
        '&:dir(rtl).MuiInputLabel-filled.MuiInputLabel-sizeSmall': { transform: 'translate(-12px, 13px) scale(1)' },
        '&:dir(rtl).MuiInputLabel-filled.MuiInputLabel-shrink': { transform: 'translate(-12px, 7px) scale(0.75)' },
        '&:dir(rtl).MuiInputLabel-filled.MuiInputLabel-shrink.MuiInputLabel-sizeSmall': { transform: 'translate(-12px, 4px) scale(0.75)' },
      } } },
      // Switches as in BSV Browser and Raycast: the one blue when on, a soft grey track when off.
      MuiSwitch: { styleOverrides: {
        root: { width: 50, height: 30, padding: 0, margin: 6, overflow: 'visible' },
        switchBase: {
          padding: 3, color: '#FFFFFF',
          '&.Mui-checked': { transform: 'translateX(20px)', color: '#FFFFFF', '& + .MuiSwitch-track': { backgroundColor: t.info, opacity: 1 } },
          '&.Mui-disabled + .MuiSwitch-track': { opacity: 0.4 },
          '&.Mui-focusVisible + .MuiSwitch-track': { outline: `3px solid ${t.focusRing}`, outlineOffset: 2 },
          '&:hover, &.Mui-checked:hover': { backgroundColor: 'transparent' },
        },
        thumb: { width: 24, height: 24, boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)' },
        track: { borderRadius: 15, opacity: 1, backgroundColor: alpha(t.textPrimary, mode === 'dark' ? 0.26 : 0.2), transition: 'background-color 200ms' },
        sizeSmall: { width: 38, height: 22, '& .MuiSwitch-switchBase': { padding: 3, '&.Mui-checked': { transform: 'translateX(16px)' } }, '& .MuiSwitch-thumb': { width: 16, height: 16 }, '& .MuiSwitch-track': { borderRadius: 11 } },
      } },
      MuiFormHelperText: { styleOverrides: { root: { ...ty.footnote, margin: '4px 14px 0' } } },
      MuiFormControlLabel: { styleOverrides: { label: ty.subhead } },
      // Dialogs: the browser's sheet title (title3, bold), subhead body text.
      MuiDialog: { styleOverrides: { paper: { borderRadius: 20, backgroundImage: 'none' } } },
      MuiDialogTitle: { styleOverrides: { root: { ...ty.title3, fontWeight: 700, padding: '24px 24px 8px' } } },
      MuiDialogContent: { styleOverrides: { root: { padding: '8px 24px' } } },
      MuiDialogContentText: { styleOverrides: { root: { ...ty.subhead, color: t.textSecondary } } },
      MuiDialogActions: { styleOverrides: { root: { padding: '16px 24px 24px', gap: 8, '& > :not(style) ~ :not(style)': { marginLeft: 0 } } } },
      MuiTab: { styleOverrides: { root: { ...ty.subhead, fontWeight: 600, textTransform: 'none', minHeight: 44, padding: '10px 16px' } } },
      // MUI's own built-in icons drawn from the same Ionicons set as everything else.
      MuiAlert: {
        defaultProps: { iconMapping: {
          success: <CheckmarkCircleOutlineIcon fontSize="inherit" />,
          info: <InformationCircleOutlineIcon fontSize="inherit" />,
          warning: <WarningOutlineIcon fontSize="inherit" />,
          error: <AlertCircleOutlineIcon fontSize="inherit" />,
        } },
        // Quiet notes, as the app's other surfaces: info a neutral tonal fill, the others a faint wash
        // of their colour; the text stays in the page's ink and only the icon carries the colour.
        styleOverrides: {
          // One look for every note: the icon centred beside the text however many lines it runs,
          // a little air around it, any action button centred at the end.
          root: { borderRadius: 14, ...ty.subhead, padding: '12px 16px', color: t.textPrimary, alignItems: 'center' },
          message: { padding: 0, textWrap: 'pretty' },
          icon: { padding: 0, marginRight: 12, opacity: 1, fontSize: 26, alignSelf: 'center' },
          action: { padding: 0, marginRight: 0, paddingLeft: 12, alignSelf: 'center' },
          standardInfo: { backgroundColor: t.fillTertiary, '& .MuiAlert-icon': { color: t.info } },
          standardSuccess: { backgroundColor: alpha(t.success, mode === 'dark' ? 0.14 : 0.08), '& .MuiAlert-icon': { color: t.success } },
          standardWarning: { backgroundColor: alpha(t.warning, mode === 'dark' ? 0.16 : 0.09), '& .MuiAlert-icon': { color: t.warning } },
          standardError: { backgroundColor: alpha(t.error, mode === 'dark' ? 0.16 : 0.08), '& .MuiAlert-icon': { color: t.error } },
        } },
      MuiAlertTitle: { styleOverrides: { root: { ...ty.subhead, fontWeight: 600, marginTop: 0, marginBottom: 2 } } },
      // The chevron sits as far from the right edge as the text does from the left (14px), with room before it.
      MuiSelect: { defaultProps: { IconComponent: ChevronDownIcon }, styleOverrides: { select: { paddingRight: '42px !important' }, icon: { right: 14, fontSize: 18, top: 'calc(50% - 9px)' } } },
      MuiNativeSelect: { defaultProps: { IconComponent: ChevronDownIcon } },
      MuiChip: { defaultProps: { deleteIcon: <CloseCircleIcon /> }, styleOverrides: { root: { borderRadius: 8, ...ty.footnote, fontWeight: 600 }, label: { paddingLeft: 10, paddingRight: 10 }, outlined: { border: 0, backgroundColor: t.fillSecondary }, clickable: { '&:hover': { backgroundColor: t.fill } } } },
      MuiAutocomplete: { defaultProps: { popupIcon: <ChevronDownIcon />, clearIcon: <CloseIcon fontSize="small" /> } },
      MuiTooltip: { defaultProps: { arrow: true }, styleOverrides: { tooltip: { ...ty.footnote, padding: '6px 10px', borderRadius: 8 } } },
      // List rows: body title over a footnote subtitle, as the browser's ListRow.
      MuiListItemText: { styleOverrides: { root: { marginTop: 0, marginBottom: 0 }, primary: ty.body, secondary: { ...ty.footnote, marginTop: 2 } } },
      MuiListSubheader: { styleOverrides: { root: { ...ty.sectionHeader, color: t.textSecondary, lineHeight: '20px', paddingTop: 16, paddingBottom: 8 } } },
      // Menus (row menus, More, the selects' lists): a raised card with soft corners, a hairline edge
      // and a layered shadow, its rows inset with their own rounded hover, icons quiet and aligned.
      MuiMenu: { styleOverrides: {
        paper: {
          borderRadius: 14, minWidth: 200, backgroundImage: 'none', backgroundColor: mode === 'dark' ? t.backgroundElevated : t.surfaceRaised,
          border: `1px solid ${mode === 'dark' ? 'rgba(255, 255, 255, 0.08)' : t.surfaceRaisedBorder}`,
          boxShadow: mode === 'dark' ? '0 16px 40px -8px rgba(0, 0, 0, 0.7), 0 2px 6px rgba(0, 0, 0, 0.4)' : '0 16px 40px -12px rgba(17, 17, 17, 0.22), 0 2px 6px rgba(17, 17, 17, 0.06)',
        },
        list: { padding: 6 },
      } },
      MuiMenuItem: { styleOverrides: { root: {
        ...ty.subhead, minHeight: 40, borderRadius: 8, paddingLeft: 10, paddingRight: 14, gap: 12,
        '&:hover': { backgroundColor: t.fillTertiary },
        '&.Mui-focusVisible': { backgroundColor: t.fillSecondary },
        '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: t.fillSecondary, fontWeight: 600 },
        '& + .MuiDivider-root': { marginTop: 6, marginBottom: 6 },
        '& .MuiListItemIcon-root': { minWidth: 0, color: t.textSecondary, '& svg': { fontSize: 18 } },
      } } },
      MuiTableCell: { styleOverrides: { root: ty.subhead, head: { fontWeight: 600 } } },
    },
    shape: { borderRadius: 6 },
    templates: {
      page_wrap: {
        maxWidth: '1120px',
        margin: 'auto',
        boxSizing: 'border-box',
        padding: '24px',
      },
      // Section titles are sentence case, as in BSV Browser.
      subheading: {
        textTransform: 'none',
        letterSpacing: '-0.1px',
        fontWeight: '600',
      },
      boxOfChips: {
        display: 'flex',
        justifyContent: 'left',
        flexWrap: 'wrap',
        gap: '8px',
      },
      chip: ({ size, backgroundColor }) => ({
        height: `${size * 32}px`,
        minHeight: `${size * 32}px`,
        backgroundColor: backgroundColor || 'transparent',
        borderRadius: '16px',
        padding: '8px',
        margin: '4px',
      }),
      chipLabel: {
        display: 'flex',
        flexDirection: 'column',
      },
      chipLabelTitle: () => ({
        fontSize: ty.subhead.fontSize,
        fontWeight: '600',
      }),
      chipLabelSubtitle: {
        fontSize: ty.footnote.fontSize,
        opacity: 1,
      },
      chipContainer: {
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
      },
    },
    spacing: 8,
  });
}

/* --------------------------------------------------------------------
 *                         AppThemeProvider
 * ------------------------------------------------------------------ */
export function AppThemeProvider({ children }: ThemeProps) {
  const { settings } = useContext(WalletContext);

  /* Detect OS-level colour-scheme preference */
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)');

  // Appearance is a device preference (see utils/displayPreferences), so it
  // applies before sign-in as well as after.
  const mode: PaletteMode = useMemo(() => {
    const preference = settings?.theme?.mode || 'system'
    if (preference === 'light' || preference === 'dark') return preference
    return prefersDarkMode ? 'dark' : 'light'
  }, [settings?.theme?.mode, prefersDarkMode])

  /* Re-compute the theme whenever `mode` flips */
  const theme = useMemo(() => createAppTheme(mode), [mode]);

  return (
    <StyledEngineProvider injectFirst>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </StyledEngineProvider>
  );
}
