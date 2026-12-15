/**
 * A workspace picture from a file someone picks: cut to the square in its middle, shrunk to
 * 128 × 128 and encoded small enough for the workspace's state (`MAX_ICON_CHARS`): WebP at the
 * best quality that fits, else JPEG on white (JPEG has no transparency). The sizing rules are in
 * messagesModel.ts (`centreSquare`, `encodeUnder`), tested there; this is the canvas around them.
 */
import { MAX_ICON_CHARS, cleanIcon } from '../../../services/messaging/spaces'
import { ICON_SIZE, centreSquare, encodeUnder } from './messagesModel'

/** Larger files aren't read (a photo straight off a camera is well under this). */
const MAX_FILE_BYTES = 25 * 1024 * 1024

/** The picture as a data URL ready for `updateSpace(ws, { icon })`, or undefined when it can't be used. */
export async function pictureToIcon (file: Blob): Promise<string | undefined> {
  if (file.size > MAX_FILE_BYTES || !/^image\//.test(file.type)) return undefined
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) } catch { return undefined }
  try {
    const { sx, sy, side } = centreSquare(bitmap.width, bitmap.height)
    if (!side) return undefined
    const draw = (background?: string) => {
      const canvas = document.createElement('canvas')
      canvas.width = ICON_SIZE
      canvas.height = ICON_SIZE
      const ctx = canvas.getContext('2d')
      if (!ctx) return undefined
      if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, ICON_SIZE, ICON_SIZE) }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, ICON_SIZE, ICON_SIZE)
      return canvas
    }
    const clear = draw()
    const white = draw('#ffffff')
    if (!clear || !white) return undefined
    return cleanIcon(encodeUnder((type, quality) => (type === 'image/jpeg' ? white : clear).toDataURL(type, quality), MAX_ICON_CHARS))
  } finally {
    bitmap.close()
  }
}
