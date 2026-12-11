import React, { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Stack, TextField } from '@mui/material'

import jsQR from 'jsqr'
import { useTranslation } from 'react-i18next'
import BottomSheet from '../../../components/BottomSheet'
import { CameraOutlineIcon, CloudUploadOutlineIcon } from '../../../components/icons'
import { tonal } from './groupStyles'

/** Camera access starts only after the user opens this sheet; every exit stops tracks. */
export default function QrScanner({ open, onClose, onRead, continuous = false, progress, title = 'Scan a payment code', description }: { open: boolean; onClose: () => void; onRead: (value: string) => void; continuous?: boolean; progress?: string; title?: string; description?: string }) {
  const { t } = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const reader = useRef(onRead)
  const closer = useRef(onClose)
  const [camera, setCamera] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  /** the camera is turned off for BSV Browser in the device's privacy settings */
  const [blocked, setBlocked] = useState(false)
  const [text, setText] = useState('')
  useEffect(() => { reader.current = onRead; closer.current = onClose }, [onRead, onClose])
  useEffect(() => {
    if (!open) { setCamera(false); setText(''); setError(''); setBlocked(false) }
  }, [open])
  useEffect(() => {
    if (!open || !camera) return
    let alive = true, stream: MediaStream | undefined, timer: ReturnType<typeof setInterval> | undefined, busy = false
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    let previous = '', previousAt = 0
    setStarting(true); setError(''); setBlocked(false)
    if (!navigator.mediaDevices?.getUserMedia) { setError(t('scan_camera_unavailable')); setCamera(false); setStarting(false); return }
    const denied = () => { setBlocked(true); setError(t('scan_camera_blocked')); setStarting(false); setCamera(false) }
    // Known to be off in the device's settings: say so rather than ask (the OS wouldn't).
    void (window.electronAPI?.system?.cameraAccess?.() ?? Promise.resolve('unknown')).catch(() => 'unknown').then(access => {
    if (!alive) return
    if (access === 'denied' || access === 'restricted') { denied(); return }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }).then(async result => {
      stream = result
      if (!alive || !video.current) { stream.getTracks().forEach(track => track.stop()); return }
      video.current.srcObject = stream
      await video.current.play()
      if (!alive) return
      setStarting(false)
      timer = setInterval(() => {
        const element = video.current
        if (!alive || busy || !context || !element?.videoWidth) return
        busy = true
        try {
          canvas.width = element.videoWidth; canvas.height = element.videoHeight
          context.drawImage(element, 0, 0)
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
          const code = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })
          if (code && (code.data !== previous || Date.now() - previousAt > 1500)) {
            previous = code.data; previousAt = Date.now(); reader.current(code.data)
            if (!continuous) { closer.current(); return }
          }
        } finally { busy = false }
      }, 150)
    }).catch(error => { if (!alive) return; if (error.name === 'NotAllowedError') { denied(); return } setError(t('scan_camera_unavailable')); setStarting(false); setCamera(false) })
    })
    return () => { alive = false; if (timer) clearInterval(timer); stream?.getTracks().forEach(track => track.stop()); if (video.current) video.current.srcObject = null }
  }, [open, camera, continuous])

  const importImage = async (file?: File) => {
    if (!file) return
    setError('')
    if (file.size > 10 * 1024 * 1024) { setError('Choose a QR image smaller than 10 MB.'); return }
    const url = URL.createObjectURL(file)
    try {
      const image = new Image(); image.src = url; await image.decode()
      const scale = Math.min(1, 1600 / Math.max(image.width, image.height))
      const canvas = document.createElement('canvas'); canvas.width = image.width * scale; canvas.height = image.height * scale
      const ctx = canvas.getContext('2d')!; ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const code = jsQR(pixels.data, pixels.width, pixels.height)
      if (!code) throw new Error('Couldn\'t find a QR code in this image. Try a clearer image.')
      reader.current(code.data); if (!continuous) onClose()
    } catch (error) { setError((error as Error).message || 'Couldn\'t read this image. Try another image.') } finally { URL.revokeObjectURL(url) }
  }
  return <BottomSheet open={open} onClose={onClose} title={title} description={description || (continuous ? 'Point your camera at the code. Keep scanning until all parts are collected.' : 'Scan a payment link, identifier, or BSV address.')} actions={<Button onClick={onClose}>Close</Button>}>
    <Stack spacing={2}>
      {error && <Alert severity="warning" action={blocked && window.electronAPI?.system ? <Button color="inherit" size="small" onClick={() => void window.electronAPI?.system?.openSettings('camera')}>{t('scan_camera_open_settings')}</Button> : undefined}>{error}</Alert>}
      {camera && <Box sx={{ bgcolor: 'common.black', borderRadius: 2, overflow: 'hidden', minHeight: 180, position: 'relative' }}><video ref={video} muted playsInline aria-label={t('a11y_pay_camera_preview')} style={{ width: '100%', display: 'block' }} />{starting && <CircularProgress size={28} aria-label={t('a11y_pay_camera_starting')} sx={{ position: 'absolute', top: '45%', left: '45%', color: 'common.white' }} />}</Box>}
      {progress && <Alert severity="info">{progress}</Alert>}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', '& > *': { flex: '1 1 0', minWidth: 160 } }}><Button sx={tonal} startIcon={<CameraOutlineIcon />} aria-pressed={camera} onClick={() => setCamera(value => !value)}>{camera ? 'Stop camera' : 'Use camera'}</Button><Button component="label" sx={tonal} startIcon={<CloudUploadOutlineIcon />}>Import QR image<input type="file" hidden accept="image/*" onChange={event => { void importImage(event.target.files?.[0]); event.target.value = '' }} /></Button></Stack>
      <TextField fullWidth multiline minRows={2} label="Or paste a code" value={text} onChange={event => setText(event.target.value)} />
      <Button variant="contained" disabled={!text.trim()} onClick={() => { for (const value of text.trim().split(/\r?\n/).filter(Boolean)) reader.current(value.trim()); setText(''); if (!continuous) onClose() }}>Read code</Button>
    </Stack>
  </BottomSheet>
}
