/**
 * Settings search, one page deeper (after 1Password): the controls on Settings' sub-pages that
 * match what was typed, under the main page's own results. Each row reads the control's name, where
 * it lives ("Wallet settings › Advanced wallet settings › App permissions") and its hint; choosing
 * it opens that page focused on the control (useFocusTarget), or the network sheet at its field.
 *
 *   const deep = useSettingsSearch(query)
 *   <SettingsSearchResults results={deep} />
 *
 * The rows are one roving list (one Tab stop, Up and Down move, Enter opens), like the page's own
 * link rows, so Down from the search field reaches them when nothing above matched. "No settings
 * match" is the caller's, shown when neither list has anything.
 *
 * The same index is in the ⌘K palette as "Settings: <name>" (useSettingsIndexCommands).
 */
import { useContext, useEffect, useMemo } from 'react'
import { Link as RouterLink, useHistory } from 'react-router-dom'
import { Box, Button, Paper, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'

import { WalletContext } from '../../../WalletContext'
import { ChevronForwardIcon, OptionsOutlineIcon } from '../../../components/icons'
import { registerCommands, type Command } from '../../../components/shell/commands'
import { ROVING_LIST_SX, ROVING_ROW_SX, useRovingList } from '../useRovingList'
import { rowHover, rowPressed, ROW_PX } from './settingsRows'
import { SETTINGS_INDEX, searchSettings, settingAvailable, settingBreadcrumb, settingHref, type SettingsSearchContext, type SettingsSearchResult, type Translate } from './settingsIndex'
import { openNetworkSettings } from './useFocusTarget'

/** What decides which settings exist, from the open wallet and this computer. */
export function useSettingsSearchContext(): SettingsSearchContext {
  const { loginType, useRemoteStorage, chain } = useContext(WalletContext)
  return useMemo(() => ({ loginType, remoteStorage: !!useRemoteStorage, chain, desktop: typeof window !== 'undefined' && !!window.electronAPI }), [loginType, useRemoteStorage, chain])
}

/** The deep results for a query (none for an empty one), in the reader's language. */
export function useSettingsSearch(query: string): SettingsSearchResult[] {
  const { t, i18n } = useTranslation()
  const context = useSettingsSearchContext()
  return useMemo(() => searchSettings(query, t as Translate, context), [query, t, i18n.language, context]) // eslint-disable-line react-hooks/exhaustive-deps
}

export const BREADCRUMB_SEPARATOR = ' › '

export default function SettingsSearchResults({ results, headingId = 'settings-deep-results-heading' }: { results: SettingsSearchResult[]; headingId?: string }) {
  const { t } = useTranslation()
  const roving = useRovingList(results.length)
  if (results.length === 0) return null
  return <Box component="section" aria-labelledby={headingId} sx={{ mb: 4 }}>
    <Typography id={headingId} component="h2" variant="subtitle1" sx={{ fontWeight: 500, mb: 1, px: 0.5 }}>{t('setsearch_results_heading')}</Typography>
    <Paper elevation={0} sx={{ borderRadius: 4, overflow: 'hidden', bgcolor: 'background.paper' }}>
      {/* A labelled list, so a screen reader says how many there are; each row is a link (or opens the network sheet). */}
      <Box component="ul" {...roving.containerProps} aria-labelledby={headingId} sx={{ ...ROVING_LIST_SX, listStyle: 'none', m: 0, p: 0 }}>
        {results.map((result, index) => <li key={result.entry.id}><ResultRow result={result} first={index === 0} rowProps={roving.itemProps(index)} /></li>)}
      </Box>
    </Paper>
  </Box>
}

function ResultRow({ result, first, rowProps }: { result: SettingsSearchResult; first: boolean; rowProps: ReturnType<ReturnType<typeof useRovingList>['itemProps']> }) {
  const { entry, title, hint, breadcrumb, href } = result
  const titleId = `setsearch-${entry.id}-title`
  return <Button
    disableRipple
    data-settings-row
    {...(href ? { component: RouterLink, to: href } : { onClick: () => openNetworkSettings(entry.anchor), 'aria-haspopup': 'dialog' as const })}
    {...rowProps}
    sx={{
      position: 'relative', display: 'flex', alignItems: 'center', gap: 2, px: ROW_PX, py: 1.5, minHeight: 60, width: '100%', borderRadius: 0,
      color: 'text.primary', textAlign: 'left', justifyContent: 'flex-start', fontWeight: 400,
      // Hairlines between rows, from the left padding, as the page's own cards.
      '&::before': first ? undefined : { content: '""', position: 'absolute', top: 0, right: 0, left: theme => theme.spacing(ROW_PX), height: '1px', bgcolor: 'divider', pointerEvents: 'none' },
      ...ROVING_ROW_SX,
      '&:hover, &:focus-visible': { bgcolor: rowHover },
      '&:active': { bgcolor: rowPressed, transform: 'none' },
      transition: 'background-color 80ms ease',
    }}
  >
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography id={titleId} variant="subtitle2">{title}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{breadcrumb.join(BREADCRUMB_SEPARATOR)}</Typography>
      {hint && <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', mt: 0.25, overflow: 'hidden', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{hint}</Typography>}
    </Box>
    <ChevronForwardIcon aria-hidden="true" sx={{ fontSize: 18, color: 'text.secondary', flexShrink: 0 }} />
  </Button>
}

/**
 * Every indexed setting as a ⌘K command, "Settings: <name>", that opens it focused. They are
 * marked `searchOnly`, for the palette to list them only once something is typed (so the empty
 * palette isn't sixty settings long). Mount once, where the palette lives.
 */
export function useSettingsIndexCommands() {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const context = useSettingsSearchContext()
  useEffect(() => {
    const translate = t as Translate
    const commands = SETTINGS_INDEX.filter(item => settingAvailable(item, context)).map(item => {
      const href = settingHref(item)
      const keywords = translate(item.keywordsKey)
      const english = translate(item.titleKey, { lng: 'en' })
      return {
        id: `settings-index.${item.id}`,
        title: t('setsearch_cmd_title', { title: translate(item.titleKey) }),
        subtitle: settingBreadcrumb(item, translate).join(BREADCRUMB_SEPARATOR),
        section: 'navigate',
        icon: OptionsOutlineIcon,
        keywords: [...(keywords === item.keywordsKey ? [] : keywords.split(/\s+/)), english, ...(item.hintKey ? [translate(item.hintKey)] : [])].filter(Boolean),
        searchOnly: true,
        perform: () => { if (href) history.push(href); else openNetworkSettings(item.anchor) },
      } satisfies Command & { searchOnly: true }
    })
    return registerCommands('settings-index', commands)
  }, [t, i18n.language, history, context])
}

/** A ⌘K mount point for the hook above, for shells that prefer a component. */
export function SettingsIndexCommands() {
  useSettingsIndexCommands()
  return null
}
