/**
 * A bottom sheet, after BSV Browser's Sheet (@bsv/expo-wallet-toolbox ui/components/ui/Sheet.tsx):
 * it rises from the bottom edge over a scrim, with 24px top corners, the sheet gradient
 * (sheetTop → sheetBase), a deep soft shadow, a grab handle and a centred headline title.
 *
 * Used for requests, tasks, details and pickers: things that belong to the screen you're on.
 * Short blocking decisions (remove, revoke, delete) stay centred dialogs.
 *
 * Built on MUI's Dialog, so focus is trapped and returned, Escape closes it, and it is named by
 * its title (role="dialog", aria-modal). On desktop there is no swipe, so there is a close
 * button; the handle can still be dragged down to close.
 */
import { forwardRef, useCallback, useId, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react'
import { Box, Dialog, IconButton, Slide, Typography, type DialogProps } from '@mui/material'
import type { TransitionProps } from '@mui/material/transitions'

import { useTranslation } from 'react-i18next'
import { ArrowBackIcon, CloseIcon } from './icons'

const SlideUp = forwardRef(function SlideUp(props: TransitionProps & { children: ReactElement }, ref: Ref<unknown>) {
  return <Slide direction="up" ref={ref} {...props} />
})

/** How far the handle has to be dragged down before letting go closes the sheet. */
const DRAG_CLOSE_PX = 96
const WIDTHS = { xs: 440, sm: 560, md: 720, lg: 960 } as const

export interface BottomSheetProps {
  open: boolean
  onClose: () => void
  /** the centred headline; omit it when `labelledBy` names the sheet from its content */
  title?: ReactNode
  /**
   * The id of a heading inside the content that names the sheet (a permission prompt's
   * question). The header then shows no title, only the close button.
   */
  labelledBy?: string
  /** one line under the title, also the sheet's accessible description */
  description?: ReactNode
  /** a back arrow in the header, for a sheet with steps */
  onBack?: () => void
  /** buttons pinned under the content */
  actions?: ReactNode
  /** fade the content out at the bottom while there's more below (default); off when the content docks its own bar there */
  fadeBottom?: boolean
  /** an icon or avatar beside the title */
  icon?: ReactNode
  width?: keyof typeof WIDTHS
  /** while something is in flight: no closing by scrim, Escape, handle or the close button */
  busy?: boolean
  /** hide the close button (e.g. a request that has to be answered with its own buttons) */
  hideClose?: boolean
  /** the title's heading level */
  titleComponent?: 'h1' | 'h2' | 'h3'
  children?: ReactNode
  /** passed through to the Dialog (TransitionProps, keepMounted, disableEscapeKeyDown, sx…) */
  DialogProps?: Partial<DialogProps>
  /** a picture across the sheet's whole top, edge to edge (an app's banner); the handle and close button sit over it */
  hero?: ReactNode
  /**
   * A header row of your own in place of the title and close button (a browse bar with its own
   * Close); name the sheet with `labelledBy`. It stays put while the content scrolls.
   */
  header?: ReactNode
}

export default function BottomSheet({ open, onClose, title, description, onBack, actions, fadeBottom = true, icon, width = 'sm', busy = false, hideClose = false, titleComponent = 'h2', labelledBy, children, DialogProps, hero, header }: BottomSheetProps) {
  const { t } = useTranslation()
  const baseId = useId()
  const titleId = `${baseId}-title`
  const descriptionId = `${baseId}-description`
  const [drag, setDrag] = useState(0)
  // Where the content can still scroll, it fades at that edge (BSV Browser's ScrollFade), so a
  // row dissolves under the header or the actions instead of being cut mid-line.
  const [edges, setEdges] = useState({ top: false, bottom: false })
  const measure = (el: HTMLElement | null) => {
    if (!el) return
    const next = { top: el.scrollTop > 2, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 2 }
    setEdges(prev => (prev.top === next.top && prev.bottom === next.bottom ? prev : next))
  }
  const start = useRef<number | null>(null)
  /**
   * The scroller, measured when it mounts, when it scrolls, and when its content changes size; not
   * on every render (an inline ref re-ran each render, e.g. every second under a countdown).
   */
  const observer = useRef<ResizeObserver | null>(null)
  const scrollRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el) return
    requestAnimationFrame(() => measure(el))
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver(() => measure(el))
      observer.current.observe(el)
      if (el.firstElementChild) observer.current.observe(el.firstElementChild)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => { if (!busy) onClose() }
  const onPointerDown = (event: React.PointerEvent) => { start.current = event.clientY; (event.target as Element).setPointerCapture?.(event.pointerId) }
  const onPointerMove = (event: React.PointerEvent) => { if (start.current !== null) setDrag(Math.max(0, event.clientY - start.current)) }
  const onPointerUp = () => { if (start.current === null) return; start.current = null; if (drag > DRAG_CLOSE_PX) close(); setDrag(0) }

  return (
    <Dialog
      open={open}
      onClose={close}
      TransitionComponent={SlideUp}
      aria-labelledby={labelledBy ?? titleId}
      aria-describedby={description ? descriptionId : undefined}
      {...DialogProps}
      sx={[{ '& .MuiDialog-container': { alignItems: 'flex-end' } }, ...(Array.isArray(DialogProps?.sx) ? DialogProps!.sx : [DialogProps?.sx])]}
      PaperProps={{
        ...DialogProps?.PaperProps,
        sx: {
          m: 0, width: '100%', maxWidth: WIDTHS[width], maxHeight: 'min(88vh, 100% - 48px)',
          borderRadius: '24px 24px 0 0',
          backgroundImage: theme => `linear-gradient(180deg, ${theme.tokens.sheetTop} 0%, ${theme.tokens.sheetBase} 100%)`,
          // No outline: deep, soft shadow sets it in front of the page (as in the browser); in dark
          // mode a faint top light keeps its edge from merging into the near-black canvas.
          boxShadow: theme => `${theme.palette.mode === 'dark' ? 'inset 0 1px 0 rgba(255, 255, 255, 0.07), ' : ''}0 -12px 40px rgba(0,0,0,0.28)`,
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          ...(DialogProps?.PaperProps?.sx as object),
        },
        // Inline, because the slide transition writes its own inline transform.
        style: drag ? { transform: `translateY(${drag}px)`, transition: 'none' } : DialogProps?.PaperProps?.style,
      }}
    >
      {hero && <Box sx={{ flexShrink: 0, '& > *': { width: '100%' } }}>{hero}</Box>}
      {/* The grab handle: decorative to assistive tech (the close button does the same job). Over a hero, it floats on the picture. */}
      <Box aria-hidden="true" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        sx={{ display: 'flex', justifyContent: 'center', pt: 1, pb: 0.5, cursor: busy ? 'default' : 'grab', touchAction: 'none', '&:active': { cursor: busy ? 'default' : 'grabbing' }, ...(hero ? { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 } : {}) }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: theme => hero ? 'rgba(255,255,255,0.7)' : theme.tokens.separator }} />
      </Box>

      {header ? <Box sx={{ flexShrink: 0, px: 1.5, pb: 1 }}>{header}</Box> : labelledBy ? (
        // Named by a heading in the content: no header row, the close button sits in the corner.
        !hideClose && <IconButton onClick={close} disabled={busy} aria-label={t('sheet_close')} sx={{ position: 'absolute', top: 8, right: 8, zIndex: 2, ...(hero ? { color: '#fff', bgcolor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)', '&:hover': { bgcolor: 'rgba(0,0,0,0.6)' } } : {}) }}><CloseIcon /></IconButton>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: '44px 1fr 44px', alignItems: 'center', px: 1, pb: description ? 0.5 : 1.5, minHeight: 44 }}>
          <Box>{onBack && <IconButton onClick={onBack} disabled={busy} aria-label={t('sheet_back')}><ArrowBackIcon /></IconButton>}</Box>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, minWidth: 0 }}>
            {icon}
            <Typography id={titleId} component={titleComponent} variant="h5" sx={{ textAlign: 'center', textWrap: 'balance' }}>{title}</Typography>
          </Box>
          <Box>{!hideClose && <IconButton onClick={close} disabled={busy} aria-label={t('sheet_close')}><CloseIcon /></IconButton>}</Box>
        </Box>
      )}
      {description && <Typography id={descriptionId} variant="body2" color="text.secondary" sx={{ px: 3, pb: 1.5, textAlign: 'center', textWrap: 'balance' }}>{description}</Typography>}

      <Box
        ref={scrollRef}
        onScroll={event => measure(event.currentTarget)}
        sx={{
          flex: 1, overflowY: 'auto', px: 3, pt: 1, pb: actions ? 2 : 3,
          // Only while an edge fades: a standing mask makes Chromium repaint the whole scroller on
          // every frame of an animated picture inside it, which flickers.
          maskImage: edges.top || (edges.bottom && fadeBottom)
            ? `linear-gradient(to bottom, ${edges.top ? 'transparent' : '#000'} 0, #000 ${edges.top ? 20 : 0}px, #000 calc(100% - ${edges.bottom && fadeBottom ? 24 : 0}px), ${edges.bottom && fadeBottom ? 'transparent' : '#000'} 100%)`
            : 'none',
        }}
      >{children}</Box>

      {actions && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 1, px: 3, pt: 2, pb: 3 }}>
          {actions}
        </Box>
      )}
    </Dialog>
  )
}
