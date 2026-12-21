import { useEffect, useId, useRef, useState } from 'react'
import { Camera, Upload } from 'lucide-react'

import {
  photoFileError,
  photoTypes,
  useCompletionPhotos,
} from '#/integrations/jobs/completion-photos'
import type {
  CompletionPhoto,
  PendingPhoto,
  PhotoKind,
} from '#/integrations/jobs/completion-photos'
import { Alert, Btn } from './ui'

const kinds: Array<PhotoKind> = ['before', 'after']

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

function SavedPhoto({
  photo,
  label,
}: {
  photo: CompletionPhoto
  label: string
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <p className="grid aspect-[4/3] place-items-center rounded-xl bg-(--paper-2) p-2 text-center text-xs text-(--ink-3)">
        Photo unavailable
      </p>
    )
  }
  return (
    <a
      href={photo.url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${label}`}
    >
      <img
        src={photo.url}
        alt={label}
        loading="lazy"
        className="aspect-[4/3] w-full rounded-xl object-cover"
        onError={() => setFailed(true)}
      />
    </a>
  )
}

export function VisitCompletionPhotos({
  organizationId,
  visitId,
  viewerId,
  disabled,
  active,
  onPendingChange,
}: {
  organizationId: string
  visitId: string
  viewerId: string
  disabled: boolean
  active?: boolean
  onPendingChange: (pending: boolean) => void
}) {
  const { query, upload } = useCompletionPhotos(
    organizationId,
    visitId,
    viewerId,
  )
  const code = query.error?.data?.code
  const accessDenied =
    code === 'UNAUTHORIZED' || code === 'FORBIDDEN' || code === 'NOT_FOUND'
  useEffect(() => {
    if (accessDenied) onPendingChange(false)
  }, [accessDenied, onPendingChange])

  return (
    <>
      {query.isPending ? (
        <p role="status" className="text-sm text-(--ink-3)">
          Loading photos…
        </p>
      ) : query.isError ? (
        <Alert tone="info" title="Couldn’t load photos">
          <Btn size="sm" variant="outline" onClick={() => void query.refetch()}>
            Retry loading photos
          </Btn>
        </Alert>
      ) : null}
      {query.data && !accessDenied && (
        <CompletionPhotos
          key={`${viewerId}:${organizationId}:${visitId}`}
          photos={query.isSuccess ? query.data.photos : undefined}
          canUpload={query.isSuccess && query.data.canUpload && !disabled}
          upload={upload}
          active={active}
          onPendingChange={onPendingChange}
        />
      )}
    </>
  )
}

export function CompletionPhotos({
  photos,
  canUpload,
  upload,
  active = true,
  onPendingChange,
}: {
  photos: Array<CompletionPhoto> | undefined
  canUpload: boolean
  upload: (photo: PendingPhoto) => Promise<void>
  /** False while the panel is hidden but still mounted. */
  active?: boolean
  onPendingChange: (pending: boolean) => void
}) {
  const id = useId()
  const [pending, setPending] = useState<
    (PendingPhoto & { preview: string }) | null
  >(null)
  const [uploading, setUploading] = useState(false)
  const [failure, setFailure] = useState<{
    kind: PhotoKind
    message: string
  } | null>(null)
  const [camera, setCamera] = useState<{
    kind: PhotoKind
    stream: MediaStream | null
    ready: boolean
  } | null>(null)
  const mounted = useRef(false)
  const preview = useRef<string | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const cameraAttempt = useRef(0)
  const video = useRef<HTMLVideoElement>(null)
  const inFlight = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      cameraAttempt.current++
      stopTracks(stream.current)
      if (preview.current) URL.revokeObjectURL(preview.current)
    }
  }, [])

  const cameraStream = camera?.stream
  useEffect(() => {
    const frame = video.current
    if (!frame || !cameraStream) return
    frame.srcObject = cameraStream
    return () => {
      frame.srcObject = null
    }
  }, [cameraStream])

  // A hidden panel must not keep the camera running.
  useEffect(() => {
    if (!active) cancelCamera()
  }, [active])

  function clearPreview() {
    if (preview.current) URL.revokeObjectURL(preview.current)
    preview.current = null
    setPending(null)
    setFailure(null)
    onPendingChange(false)
  }

  function select(kind: PhotoKind, file: File) {
    const error = photoFileError(file)
    if (error) {
      setFailure({ kind, message: error })
      return
    }
    cameraAttempt.current++
    clearPreview()
    const url = URL.createObjectURL(file)
    preview.current = url
    setPending({ kind, file, requestId: crypto.randomUUID(), preview: url })
    onPendingChange(true)
  }

  async function save() {
    if (!pending || inFlight.current) return
    inFlight.current = true
    setUploading(true)
    setFailure(null)
    try {
      await upload(pending)
      if (mounted.current) clearPreview()
    } catch (error) {
      if (mounted.current) {
        setFailure({
          kind: pending.kind,
          message:
            error instanceof Error
              ? error.message
              : 'Upload failed. Try again.',
        })
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setUploading(false)
    }
  }

  function cancelCamera() {
    cameraAttempt.current++
    stopTracks(stream.current)
    stream.current = null
    setCamera(null)
  }

  async function takePhoto(kind: PhotoKind, input: HTMLInputElement | null) {
    setFailure(null)
    if (input && 'capture' in input && navigator.maxTouchPoints > 0) {
      input.click()
      return
    }
    const attempt = ++cameraAttempt.current
    setCamera({ kind, stream: null, ready: false })
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      if (cameraAttempt.current !== attempt) {
        stopTracks(media)
        return
      }
      stream.current = media
      setCamera({ kind, stream: media, ready: false })
    } catch {
      if (cameraAttempt.current !== attempt) return
      cancelCamera()
      setFailure({
        kind,
        message:
          'Camera access is unavailable. Allow camera access or upload from device.',
      })
    }
  }

  function capture(kind: PhotoKind) {
    const frame = video.current
    if (!frame?.videoWidth || !frame.videoHeight) return
    const canvas = document.createElement('canvas')
    const scale = Math.min(
      1,
      2560 / Math.max(frame.videoWidth, frame.videoHeight),
    )
    canvas.width = Math.max(1, Math.round(frame.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(frame.videoHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) {
      cancelCamera()
      setFailure({
        kind,
        message: 'Couldn’t capture the photo. Upload from device instead.',
      })
      return
    }
    context.drawImage(frame, 0, 0, canvas.width, canvas.height)
    cancelCamera()
    const attempt = cameraAttempt.current
    canvas.toBlob(
      (blob) => {
        if (cameraAttempt.current !== attempt) return
        if (blob)
          select(
            kind,
            new File([blob], 'appointment.jpg', { type: 'image/jpeg' }),
          )
        else
          setFailure({
            kind,
            message: 'Couldn’t capture the photo. Try again.',
          })
      },
      'image/jpeg',
      0.9,
    )
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {kinds.map((kind) => {
        const title = kind === 'before' ? 'Before' : 'After'
        const saved = photos?.filter((photo) => photo.kind === kind)
        const pickerId = `${id}-${kind}-picker`
        const cameraId = `${id}-${kind}-camera`
        const selectFromInput = (e: React.ChangeEvent<HTMLInputElement>) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) select(kind, file)
        }
        return (
          <section
            key={kind}
            aria-labelledby={`${id}-${kind}`}
            className="space-y-2"
          >
            <h3
              id={`${id}-${kind}`}
              className="text-xs font-bold tracking-wider text-(--ink-3) uppercase"
            >
              {title} photos
            </h3>
            {saved?.length ? (
              <div className="grid grid-cols-2 gap-2">
                {saved.map((photo, index) => (
                  <SavedPhoto
                    key={photo.id}
                    photo={photo}
                    label={`${title.toLowerCase()} photo ${index + 1}`}
                  />
                ))}
              </div>
            ) : saved ? (
              <p className="text-sm text-(--ink-3)">No photos yet.</p>
            ) : null}
            {canUpload && !pending && !camera && (
              <div className="flex flex-wrap gap-2">
                <Btn
                  size="sm"
                  variant="outline"
                  icon={Upload}
                  onClick={() => document.getElementById(pickerId)?.click()}
                >
                  Upload from device
                </Btn>
                <Btn
                  size="sm"
                  variant="outline"
                  icon={Camera}
                  onClick={() => {
                    const input = document.getElementById(cameraId)
                    void takePhoto(
                      kind,
                      input instanceof HTMLInputElement ? input : null,
                    )
                  }}
                >
                  Take photo
                </Btn>
              </div>
            )}
            {canUpload && (
              <>
                <input
                  id={pickerId}
                  aria-label={`Choose ${kind} photo`}
                  type="file"
                  accept={photoTypes}
                  hidden
                  onChange={selectFromInput}
                />
                <input
                  id={cameraId}
                  aria-label={`Capture ${kind} photo`}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={selectFromInput}
                />
              </>
            )}
            {camera?.kind === kind && (
              <div className="space-y-2">
                <video
                  ref={video}
                  autoPlay
                  muted
                  playsInline
                  aria-label="Camera preview"
                  onCanPlay={() =>
                    setCamera((current) =>
                      current ? { ...current, ready: true } : null,
                    )
                  }
                  className="aspect-[4/3] w-full rounded-xl bg-(--ink-1) object-contain"
                />
                {!camera.ready && (
                  <p role="status" className="text-sm">
                    Waiting for camera…
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Btn
                    size="sm"
                    disabled={!camera.ready || !canUpload}
                    onClick={() => capture(kind)}
                  >
                    Capture
                  </Btn>
                  <Btn size="sm" variant="outline" onClick={cancelCamera}>
                    Cancel camera
                  </Btn>
                </div>
              </div>
            )}
            {pending?.kind === kind && (
              <div className="space-y-2 rounded-xl border border-(--line) p-2">
                <img
                  src={pending.preview}
                  alt={`Unsaved ${kind} photo`}
                  className="aspect-[4/3] w-full rounded-lg object-contain"
                />
                <div className="flex flex-wrap gap-2">
                  <Btn
                    size="sm"
                    disabled={uploading || !canUpload}
                    onClick={save}
                  >
                    {uploading
                      ? 'Adding photo…'
                      : failure
                        ? 'Retry add photo'
                        : 'Add photo'}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="outline"
                    disabled={uploading}
                    onClick={clearPreview}
                  >
                    Discard photo
                  </Btn>
                </div>
              </div>
            )}
            {failure?.kind === kind && (
              <p role="alert" className="text-sm text-(--ink-2)">
                {failure.message}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}
