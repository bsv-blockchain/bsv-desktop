/**
 * The "What's new" sheet: the running version's release notes, on its first launch after an
 * update (see whatsNewStore.ts). Nothing when the notes can't be loaded, and it gives way to the
 * first-run welcome.
 *
 * Laid out like the stores' update pages: a header picture (the app icon with its new version),
 * the title and one line, then the notes reading straight on the sheet, and "Got it" with a link
 * to the full release.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Typography } from '@mui/material'
import { UserContext } from '../../UserContext'
import BottomSheet from '../BottomSheet'
import { ReleaseNotes } from '../UpdateNotification'
import WhatsNewArt from '../art/WhatsNewArt'
import { OpenOutlineIcon } from '../icons'
import { onOpenFirstRun } from '../firstRun/firstRunStore'
import { releaseNotesToHtml } from '../../utils/formatReleaseNotes'
import { loadReleaseNotes, markWhatsNewPending, markWhatsNewSeen, takeWhatsNewDue } from './whatsNewStore'

const RELEASE_PAGE = 'https://github.com/bsv-blockchain/bsv-desktop/releases/tag/'

/** Decided once per launch: the first decision records the version. */
const decided = new Map<string, boolean>()
function dueOnce(version: string): boolean {
  if (!decided.has(version)) decided.set(version, takeWhatsNewDue(version))
  return decided.get(version)!
}

export default function WhatsNew() {
  const { t } = useTranslation()
  const { appVersion } = useContext(UserContext)
  const [notes, setNotes] = useState('')
  const [open, setOpen] = useState(false)
  const html = useMemo(() => releaseNotesToHtml(notes), [notes])

  useEffect(() => {
    if (!appVersion || !dueOnce(appVersion)) return
    let alive = true
    let welcomed = false
    const stop = onOpenFirstRun(() => { welcomed = true; setOpen(false) })
    let unreachable = false
    const load = () => {
      unreachable = false
      void loadReleaseNotes(appVersion, { onUnreachable: () => { unreachable = true } }).then(text => {
        // Unmounted meanwhile: a later mount in this launch tries again.
        if (!alive) return
        // Offline or GitHub down: still owed. Try again when the connection is back, or next launch.
        if (!text && unreachable) { markWhatsNewPending(appVersion); return }
        window.removeEventListener('online', load)
        decided.set(appVersion, false)
        // Never with nothing in it. Never over the welcome, which stands in for it.
        if (!text) return
        markWhatsNewSeen(appVersion)
        if (welcomed) return
        setNotes(text)
        setOpen(true)
      })
    }
    window.addEventListener('online', load)
    load()
    return () => { alive = false; stop(); window.removeEventListener('online', load) }
  }, [appVersion])

  if (!html) return null
  const tag = appVersion?.startsWith('v') ? appVersion : `v${appVersion}`
  return (
    <BottomSheet
      open={open}
      onClose={() => setOpen(false)}
      labelledBy="whats-new-title"
      hero={<WhatsNewArt version={appVersion} />}
      actions={<>
        {/* Two equal halves, as on the app's other two-button sheets. */}
        <Button component="a" variant="outlined" size="large" href={`${RELEASE_PAGE}${encodeURIComponent(tag)}`} target="_blank" rel="noreferrer" endIcon={<OpenOutlineIcon sx={{ fontSize: 16 }} />} sx={{ flex: '1 1 0', minWidth: 0 }}>{t('whats_new_all_notes')}</Button>
        <Button variant="contained" size="large" onClick={() => setOpen(false)} sx={{ flex: '1 1 0', minWidth: 0 }}>{t('whats_new_got_it')}</Button>
      </>}
    >
      <Box sx={{ textAlign: 'center', pt: 1, pb: 3 }}>
        <Typography id="whats-new-title" variant="h3" component="h2">{t('whats_new_title')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, textWrap: 'balance' }}>{t('whats_new_description', { version: appVersion })}</Typography>
      </Box>
      <ReleaseNotes html={html} labelledBy="whats-new-title" plain />
    </BottomSheet>
  )
}
