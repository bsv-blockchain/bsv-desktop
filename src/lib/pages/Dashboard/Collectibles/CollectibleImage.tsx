/**
 * A collectible's picture in a square: loaded once it scrolls near the screen, a pulsing
 * placeholder while it loads, and a quiet stand-in when there is no picture (text inscriptions
 * show their first lines; other kinds name their type) or it couldn't be loaded.
 */
import { useEffect, useRef, useState } from 'react'
import { Box, Typography, type SxProps, type Theme } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { SkeletonBlock } from '../../../components/Skeleton'
import { DocumentTextOutlineIcon, ImageOutlineIcon } from '../../../components/icons'
import type { Chain } from '../../../utils/woc'
import { usePicture } from './collectiblesArt'
import type { Collectible } from './collectiblesModel'

/**
 * True once the element has come within `margin` of the viewport (it stays true). Nothing is
 * watched until `enabled` (an activity row only watches once it knows it has a picture to show).
 */
export function useNearScreen<T extends Element>(margin = '300px', enabled = true): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!enabled || !el || near) return
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect() } }, { rootMargin: margin })
    observer.observe(el)
    return () => observer.disconnect()
  }, [near, margin, enabled])
  return [ref, near]
}

export default function CollectibleImage({ item, chain, radius = 12, eager = false, alt = '', sx }: {
  /** the item, or just where it is and its picture (an activity's collectible) */
  item: Pick<Collectible, 'outpoint' | 'picture'> | undefined
  chain: Chain
  radius?: number
  /** load straight away (the detail sheet), not when it scrolls into view */
  eager?: boolean
  /** the picture's text alternative; empty when the name is shown beside it */
  alt?: string
  sx?: SxProps<Theme>
}) {
  const { t } = useTranslation()
  const [ref, near] = useNearScreen<HTMLDivElement>()
  const picture = usePicture(item, chain, eager || near)
  const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [picture.url])
  const kind = item?.picture.kind
  const failed = picture.status === 'error' || broken

  return <Box ref={ref} sx={[{ position: 'relative', width: '100%', aspectRatio: '1 / 1', borderRadius: `${radius}px`, overflow: 'hidden', bgcolor: theme => theme.tokens.fillTertiary }, ...(Array.isArray(sx) ? sx : [sx])]}>
    {picture.status === 'ready' && !broken
      ? <Box component="img" src={picture.url} alt={alt} draggable={false} onError={() => setBroken(true)}
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', imageRendering: 'auto' }} />
      : (picture.status === 'loading' || picture.status === 'idle') && (kind === 'b' || kind === 'inline')
        ? <SkeletonBlock width="100%" height={0} radius={0} sx={{ position: 'absolute', inset: 0, height: '100%' }} />
        : <Box role={alt ? 'img' : undefined} aria-label={alt || undefined} sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, p: 2, color: 'text.secondary', textAlign: 'center' }}>
            {item?.picture.kind === 'text' && !failed
              ? <Typography component="span" variant="caption" aria-hidden={!!alt} sx={{ display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: item.picture.contentType === 'application/json' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined }}>{item.picture.text}</Typography>
              : <>
                  {kind === 'text' ? <DocumentTextOutlineIcon aria-hidden="true" sx={{ fontSize: 28, opacity: 0.6 }} /> : <ImageOutlineIcon aria-hidden="true" sx={{ fontSize: 28, opacity: 0.6 }} />}
                  <Typography component="span" variant="caption" aria-hidden={!!alt}>
                    {failed ? t('collect_picture_failed') : item?.picture.kind === 'none' ? item.picture.contentType : t('collect_picture_none')}
                  </Typography>
                </>}
          </Box>}
  </Box>
}
