import type { CSSProperties, ReactNode } from 'react'
import { useHistory } from 'react-router-dom'
import { useTheme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import './styles.css'

/**
 * Shared frame for the policy pages. styles.css reads its colours and font stack
 * from the `--policy-*` custom properties set here from the theme tokens, so the pages
 * follow light and dark mode. The text is English only, so it is marked
 * lang="en" whatever the UI language (WCAG 3.1.2); the Back button keeps the UI language.
 */
export default function PolicyLayout({ className, children }: { className: 'privacy' | 'usage'; children: ReactNode }) {
  const history = useHistory()
  const { t } = useTranslation()
  const { tokens, fonts } = useTheme()
  const vars = {
    '--policy-font': fonts.sans,
    '--policy-canvas': tokens.canvasBase,
    '--policy-surface': tokens.surfaceRaised,
    '--policy-text': tokens.textPrimary,
    '--policy-text-secondary': tokens.textSecondary,
    '--policy-separator': tokens.separator,
    '--policy-link': tokens.info,
    '--policy-hover': tokens.fillTertiary,
    '--policy-focus': tokens.focusRing,
  } as CSSProperties
  return (
    <main className={className} style={vars}>
      <div className="back-button">
        <button type="button" onClick={() => history.goBack()} aria-label={t('back_button')}>
          <svg aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="feather feather-arrow-left"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
        </button>
      </div>
      {/* The policy text, not the translated Back label. */}
      <div className="container" lang="en">
        {children}
      </div>
    </main>
  )
}
