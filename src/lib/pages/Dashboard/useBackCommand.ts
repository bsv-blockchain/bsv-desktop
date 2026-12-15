/** "Back" in the ⌘K palette, for pages with a back button in their header (it does the same). */
import { useTranslation } from 'react-i18next'
import { usePageCommands } from '../../components/shell/commands'
import { ArrowBackIcon } from '../../components/icons'

export function useBackCommand(history: { go: (n: number) => void }) {
  const { t } = useTranslation()
  usePageCommands('page-back', [
    { id: 'page.back', title: t('cmd_back'), section: 'page', icon: ArrowBackIcon, keywords: ['return', 'previous'], perform: () => history.go(-1) },
  ], [t, history])
}
