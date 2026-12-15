import '@mui/material/styles';
import '@mui/material/Typography';
import type { CSSProperties } from 'react';
import type { ColorTokens } from './components/themeTokens';

declare module '@mui/material/styles' {
  interface Theme {
    /** BSV Browser-aligned colour tokens for the current mode. See components/themeTokens.ts. */
    tokens: ColorTokens;
    /** The system UI font and the monospace font for keys, hashes and logs. See components/themeTypography.ts. */
    fonts: { sans: string; mono: string };
    approvals: {
      protocol: string;
      basket: string;
      identity: string;
      renewal: string;
    };
  }

  // allow configuration using `createTheme`
  interface ThemeOptions {
    tokens?: ColorTokens;
    fonts?: { sans: string; mono: string };
    approvals?: {
      protocol?: string;
      basket?: string;
      identity?: string;
      renewal?: string;
    };
  }

  /** BSV Browser's `display` style: one focal figure (an amount) per screen. */
  interface TypographyVariants {
    display: CSSProperties;
  }
  interface TypographyVariantsOptions {
    display?: CSSProperties;
  }
}

declare module '@mui/material/Typography' {
  interface TypographyPropsVariantOverrides {
    display: true;
  }
}
