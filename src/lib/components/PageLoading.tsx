import { useTranslation } from 'react-i18next'
import AppLogo from './AppLogo'

/** Full-screen loading state, announced to screen readers (WCAG 4.1.3). */
export default function PageLoading() {
  const { t } = useTranslation()
  return <div role="status" aria-label={t('a11y_loading')} aria-busy="true" style={{
    height: '100vh',
    width: '100vw',
    maxWidth: '100%',
    display: 'grid',
    placeItems: 'center'
  }}>
    <AppLogo rotate size={128} />
  </div>
}
