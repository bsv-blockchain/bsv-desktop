import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  LinearProgress,
  Box,
  Stack
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { visuallyHidden } from '@mui/utils';
import { toast } from '../utils/toast'
import { releaseNotesToHtml } from '../utils/formatReleaseNotes';
import { rememberReleaseNotes } from './shell/whatsNewStore';

interface UpdateInfo {
  version: string;
  releaseDate?: string;
  releaseNotes?: string | Array<{ version: string; note: string | null }> | null;
}

interface DownloadProgress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

interface UpdateNotificationProps {
  manualUpdateInfo?: UpdateInfo | null;
  onDismissManualUpdate?: () => void;
}

const dialogPaperSx = {
  width: '100%',
  maxWidth: 520
} as const;

export const UpdateNotification: React.FC<UpdateNotificationProps> = ({
  manualUpdateInfo,
  onDismissManualUpdate
}) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [updateReady, setUpdateReady] = useState(false);

  const notesHtml = useMemo(
    () => releaseNotesToHtml(updateInfo?.releaseNotes),
    [updateInfo?.releaseNotes]
  );

  // Handle manual update info from Settings
  useEffect(() => {
    if (manualUpdateInfo) {
      setUpdateInfo(manualUpdateInfo);
      setUpdateAvailable(true);
    }
  }, [manualUpdateInfo]);

  useEffect(() => {
    if (!window.electronAPI?.updates) return;

    // Query current update state on mount (in case we missed the event)
    const checkPendingUpdate = async () => {
      try {
        const result = await window.electronAPI.updates.getState();
        if (result.success && result.state) {
          const state = result.state;

          // If update is ready to install
          rememberReleaseNotes(state.updateInfo);
          if (state.ready && state.updateInfo) {
            setUpdateInfo(state.updateInfo);
            setUpdateReady(true);
          }
          // If download is in progress
          else if (state.downloading && state.downloadProgress) {
            setUpdateInfo(state.updateInfo);
            setDownloadProgress(state.downloadProgress);
            setDownloading(true);
          }
          // If update is available but not downloaded
          else if (state.available && state.updateInfo && !state.downloading && !state.ready) {
            setUpdateInfo(state.updateInfo);
            setUpdateAvailable(true);
          }
        }
      } catch (error) {
        console.error('Failed to check pending update:', error);
      }
    };

    // Check immediately on mount
    checkPendingUpdate();

    // Listen for update available
    window.electronAPI.updates.onUpdateAvailable((info: UpdateInfo) => {
      console.log('Update available:', info);
      rememberReleaseNotes(info);
      setUpdateInfo(info);
      setUpdateAvailable(true);
    });

    // Listen for download progress
    window.electronAPI.updates.onDownloadProgress((progress: DownloadProgress) => {
      console.log('Download progress:', progress);
      setDownloadProgress(progress);
    });

    // Listen for update downloaded
    window.electronAPI.updates.onUpdateDownloaded((info: UpdateInfo) => {
      console.log('Update downloaded:', info);
      // Kept for the "What's new" sheet on this version's first launch.
      rememberReleaseNotes(info);
      setDownloading(false);
      setUpdateReady(true);
      toast.success(t('update_notification_downloaded_success'));
    });

    // Listen for errors
    window.electronAPI.updates.onUpdateError((error: string) => {
      console.error('Update error:', error);
      setDownloading(false);
      console.error('[UpdateNotification] Update failed:', error);
      toast.error(t('update_notification_error_prefix'));
    });

    return () => {
      window.electronAPI?.updates?.removeAllListeners();
    };
  }, []);

  const handleDownload = async () => {
    try {
      setDownloading(true);
      setUpdateAvailable(false);
      await window.electronAPI.updates.download();
      toast.info(t('update_notification_downloading'));
    } catch (error) {
      console.error('Failed to start download:', error);
      toast.error(t('update_notification_failed_to_start_download'));
      setDownloading(false);
    }
  };

  const handleInstall = async () => {
    try {
      await window.electronAPI.updates.install();
    } catch (error) {
      console.error('Failed to install update:', error);
      toast.error(t('update_notification_failed_to_install'));
    }
  };

  const handleDismiss = () => {
    setUpdateAvailable(false);
    if (onDismissManualUpdate) {
      onDismissManualUpdate();
    }
  };

  const handleDismissReady = () => {
    setUpdateReady(false);
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return t('update_notification_zero_bytes');
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  const { tokens } = theme;

  const versionChip = updateInfo?.version ? (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        px: 1.5,
        py: 0.5,
        borderRadius: '999px',
        typography: 'caption',
        // Semibold, as the theme's Chip label (footnote 600).
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
        color: 'text.secondary',
        backgroundColor: tokens.fillSecondary
      }}
    >
      <Box component="span" sx={visuallyHidden}>{t('a11y_update_version_prefix')} </Box>
      {updateInfo.version}
    </Box>
  ) : null;

  return (
    <>
      {/* Update Available Dialog */}
      <Dialog
        open={updateAvailable}
        onClose={handleDismiss}
        fullWidth
        PaperProps={{ sx: dialogPaperSx }}
        aria-labelledby="update-available-title"
        aria-describedby="update-available-description"
      >
        <DialogTitle component="div">
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
            <Typography id="update-available-title" component="h2" variant="inherit">
              {t('update_notification_available_title')}
            </Typography>
            {versionChip}
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Typography id="update-available-description" variant="body2" color="text.primary">
            {t('update_notification_available_body')}
          </Typography>
          {notesHtml ? (
            <Box sx={{ mt: 3 }}>
              <Typography
                id="update-release-notes-label"
                variant="overline"
                sx={{
                  display: 'block',
                  mb: 1,
                  color: 'text.secondary'
                }}
              >
                {t('update_notification_release_notes_label')}
              </Typography>
              <ReleaseNotes html={notesHtml} labelledBy="update-release-notes-label" />
            </Box>
          ) : null}
          <Typography variant="body2" color="text.secondary" sx={{ mt: notesHtml ? 2 : 1.5 }}>
            {t('update_notification_data_preserved')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDismiss} color="primary">
            {t('update_notification_later')}
          </Button>
          <Button onClick={handleDownload} color="primary" variant="contained">
            {t('update_notification_download_update')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Downloading Dialog */}
      <Dialog open={downloading} disableEscapeKeyDown fullWidth PaperProps={{ sx: dialogPaperSx }} aria-labelledby="update-downloading-title" aria-describedby="update-downloading-description">
        <DialogTitle component="div">
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
            <Typography id="update-downloading-title" component="h2" variant="inherit">
              {t('update_notification_downloading_title')}
            </Typography>
            {versionChip}
          </Stack>
        </DialogTitle>
        <DialogContent sx={{ pb: 3 }}>
          <Typography id="update-downloading-description" variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {t('update_notification_downloading_body', { version: updateInfo?.version })}
          </Typography>
          {downloadProgress && (
            <Box>
              <Typography
                variant="h1"
                component="p"
                sx={{
                  fontVariantNumeric: 'tabular-nums',
                  mb: 2,
                  color: 'text.primary'
                }}
                aria-hidden="true"
              >
                {downloadProgress.percent.toFixed(0)}%
              </Typography>
              {/* Progressbar exposes the percentage itself (WCAG 4.1.2), so the big number above is hidden. */}
              <LinearProgress
                variant="determinate"
                value={downloadProgress.percent}
                color="info"
                aria-labelledby="update-downloading-title"
                sx={{
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: tokens.fill,
                  '& .MuiLinearProgress-bar': { borderRadius: 999 }
                }}
              />
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mt: 1.5, fontVariantNumeric: 'tabular-nums' }}
              >
                {formatBytes(downloadProgress.transferred)} / {formatBytes(downloadProgress.total)}
                {downloadProgress.bytesPerSecond > 0
                  ? ` · ${formatBytes(downloadProgress.bytesPerSecond)}/s`
                  : ''}
              </Typography>
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* Update Ready Dialog */}
      <Dialog
        open={updateReady}
        onClose={handleDismissReady}
        fullWidth
        PaperProps={{ sx: dialogPaperSx }}
        aria-labelledby="update-ready-title"
        aria-describedby="update-ready-description"
      >
        <DialogTitle component="div">
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
            <Typography id="update-ready-title" component="h2" variant="inherit">
              {t('update_notification_ready_title')}
            </Typography>
            {versionChip}
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Typography id="update-ready-description" variant="body2" color="text.primary" sx={{ mb: 1.5 }}>
            {t('update_notification_ready_body')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('update_notification_ready_restart_note')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleDismissReady} color="primary">
            {t('update_notification_install_later')}
          </Button>
          <Button onClick={handleInstall} color="primary" variant="contained">
            {t('update_notification_install_and_restart')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

/**
 * Sanitized release notes (see formatReleaseNotes.ts) in a scrolling panel. Shared by the update
 * dialog and the "What's new" sheet. Theme tokens, so the notes follow light/dark mode and keep
 * AA contrast (WCAG 1.4.3).
 */
/** GitHub's mark (octicon mark-github), as a mask for release-note links. */
const CHEVRON_DOWN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4" fill="none" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>')}`
const GITHUB_MARK = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>')}`

export const ReleaseNotes: React.FC<{ html: string; labelledBy: string; maxHeight?: number; plain?: boolean }> = ({ html, labelledBy, maxHeight = 300, plain = false }) => {
  const theme = useTheme();
  const { tokens } = theme;
  const linkColor = tokens.info;
  const { t } = useTranslation();
  const notesRef = useRef<HTMLDivElement | null>(null);

  // A shortened change gets a chevron after its credit; it opens the full text in place. Shown
  // only where the text is actually cut short, checked again when the sheet changes size.
  const label = useCallback((button: Element, open: boolean) => {
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', t(open ? 'notes_show_less' : 'notes_show_full'));
  }, [t]);
  useEffect(() => {
    const root = notesRef.current;
    if (!root) return;
    const check = () => {
      root.querySelectorAll('li.notes-credited').forEach(item => {
        const what = item.querySelector('.notes-what') as HTMLElement | null;
        const more = item.querySelector('.notes-more') as HTMLButtonElement | null;
        if (!what || !more) return;
        if (!item.classList.contains('notes-open')) more.hidden = what.scrollWidth <= what.clientWidth + 1;
        label(more, item.classList.contains('notes-open'));
      });
    };
    check();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    observer?.observe(root);
    return () => observer?.disconnect();
  }, [html, label]);
  const onNotesClick = (event: React.MouseEvent) => {
    const more = (event.target as Element).closest?.('.notes-more');
    const item = more?.closest('li');
    if (!more || !item) return;
    label(more, item.classList.toggle('notes-open'));
  };
  /**
   * Plain: the notes read straight on the sheet (it scrolls them), each list item with a small
   * check, section headings with room above. Otherwise a sunken panel that scrolls on its own.
   */
  const plainStyle = plain ? {
    typography: 'body1',
    lineHeight: 1.6,
    '& h1, & h2, & h3': { color: tokens.textPrimary, textWrap: 'balance', mt: 3.5, mb: 1.25, typography: 'subtitle1', fontWeight: 600 },
    '& ul, & ol': { my: 1.5, pl: 0, listStyle: 'none' },
    '& > ul > li, & > ol > li': {
      position: 'relative', pl: '32px', mb: 1.25,
      '&::before': {
        content: '"✓"', position: 'absolute', left: 0, top: '0.15em', width: 20, height: 20, borderRadius: '50%',
        display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700, lineHeight: 1,
        color: tokens.success, backgroundColor: alpha(tokens.success, theme.palette.mode === 'dark' ? 0.18 : 0.12),
      },
    },
    '& li li': { position: 'relative', pl: 2, mb: 0.5, color: tokens.textSecondary, '&::before': { content: '""', position: 'absolute', left: 4, top: '0.7em', width: 4, height: 4, borderRadius: '50%', backgroundColor: 'currentColor' } },
    '& li > ul': { mt: 0.75, mb: 0 },
  } : {};
  return (
    // Scrollable region: focusable so keyboard users can scroll it (WCAG 2.1.1). Plain notes
    // scroll with their sheet, so they're a plain labelled region.
    <Box
      className="update-release-notes"
      role="region"
      aria-labelledby={labelledBy}
      tabIndex={plain ? undefined : 0}
      sx={{
        ...(plain ? {} : { px: 2.5, py: 2, maxHeight, overflow: 'auto', borderRadius: '12px', backgroundColor: tokens.surfaceSunken }),
        color: tokens.textPrimary,
        typography: 'body2',
        '& > :first-of-type': { mt: 0 },
        '& > :last-child': { mb: 0 },
        '& h1, & h2, & h3': {
          color: tokens.textPrimary,
          textWrap: 'balance',
          mt: 3,
          mb: 1
        },
        '& h1': { typography: 'subtitle1' },
        '& h2, & h3': { typography: 'subtitle2' },
        '& p': { my: 1.5 },
        '& ul, & ol': { my: 1.5, pl: 2.5 },
        '& li': { mb: 0.5 },
        // An entry with its credit stays on one line: the change is shortened (its full text on
        // hover), the name and GitHub mark never are (formatReleaseNotes splitCredits).
        '& li.notes-credited': { display: 'flex', alignItems: 'baseline', gap: '0.35em', minWidth: 0 },
        '& .notes-what': { flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        '& .notes-by': { flexShrink: 0, whiteSpace: 'nowrap', color: tokens.textSecondary },
        '& .notes-more': {
          display: 'inline-grid', placeItems: 'center', width: 22, height: 22, ml: 0.5, p: 0, verticalAlign: '-5px', border: 0, borderRadius: '6px',
          cursor: 'pointer', color: tokens.textSecondary, backgroundColor: tokens.fillTertiary, transition: 'background-color 120ms, color 120ms',
          '&::before': { content: '""', width: 14, height: 14, backgroundColor: 'currentColor', mask: `url("${CHEVRON_DOWN}") center / contain no-repeat`, WebkitMask: `url("${CHEVRON_DOWN}") center / contain no-repeat`, transition: 'transform 200ms' },
          '&:hover': { color: tokens.textPrimary, backgroundColor: tokens.fillSecondary },
          '&:focus-visible': { outline: `2px solid ${tokens.focusRing}`, outlineOffset: 2 },
          '&[hidden]': { display: 'none' },
        },
        // Open: the whole change, wrapping, with its credit after it.
        '& li.notes-credited.notes-open': { display: 'block' },
        '& li.notes-open .notes-what': { whiteSpace: 'normal', overflow: 'visible' },
        '& li.notes-open .notes-more::before': { transform: 'rotate(180deg)' },
        '& li::marker': { color: alpha(linkColor, 0.7) },
        '& a': {
          color: `${linkColor} !important`,
          textDecoration: 'underline',
          textDecorationColor: alpha(linkColor, 0.35),
          textUnderlineOffset: '3px'
        },
        '& a:hover': {
          color: `${linkColor} !important`,
          textDecorationColor: linkColor
        },
        '& a:visited': {
          color: `${linkColor} !important`
        },
        '& code': {
          fontFamily: theme.fonts.mono,
          // Mono glyphs run large beside the system font; size inline code to the text around it.
          fontSize: '0.88em',
          px: 0.5,
          py: 0.25,
          borderRadius: '4px',
          backgroundColor: tokens.fill
        },
        '& pre': {
          my: 1.5,
          px: 1.5,
          py: 1,
          overflow: 'auto',
          borderRadius: '6px',
          backgroundColor: tokens.fillSecondary
        },
        '& pre code': {
          px: 0,
          backgroundColor: 'transparent'
        },
        '& hr': {
          border: 0,
          // A divider inside the notes, not an outline around them.
          borderTop: `1px solid ${theme.palette.divider}`,
          my: 2
        },
        // Semibold, the theme's emphasis weight, rather than the browser's 700 for <strong>.
        '& strong': { fontWeight: 600, color: tokens.textPrimary },
        // A GitHub link written out in full, shown as the GitHub mark (formatReleaseNotes.ts names it).
        '& a.notes-gh': {
          display: 'inline-grid', placeItems: 'center', width: 22, height: 22, ml: 0.5, verticalAlign: '-5px', borderRadius: '6px',
          textDecoration: 'none', color: `${tokens.textSecondary} !important`, backgroundColor: tokens.fillTertiary,
          transition: 'background-color 120ms, color 120ms',
          '&::before': { content: '""', width: 14, height: 14, backgroundColor: 'currentColor', mask: `url("${GITHUB_MARK}") center / contain no-repeat`, WebkitMask: `url("${GITHUB_MARK}") center / contain no-repeat` },
          '&:hover': { color: `${tokens.textPrimary} !important`, backgroundColor: tokens.fillSecondary },
          '&:focus-visible': { outline: `2px solid ${tokens.focusRing}`, outlineOffset: 2 },
        },
        ...plainStyle
      }}
      ref={notesRef}
      onClick={onNotesClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
