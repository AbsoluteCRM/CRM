import {
  imageExtension,
  MAX_BODY_SIZE,
  MAX_FILE_SIZE,
  resolveTarget,
  uploadConfig,
  uuidPattern,
} from './validation.ts'
import type { UploadConfig } from './validation.ts'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type Result = { data: unknown; error: unknown }
type FinalizeInput = {
  p_actor_id: string
  p_organization_id: string
  p_visit_id: string
  p_request_id: string
  p_kind: 'before' | 'after'
  p_object_key: string
  p_public_url: string
  p_content_type: string
  p_size_bytes: number
}
type FinalizeResult = {
  data: {
    object_key: string
    request_id: string
    kind: string
    public_url: string
  } | null
  error: { code?: string } | null
}

export type Dependencies = {
  authenticate: (
    jwt: string,
  ) => Promise<{ id: string; is_anonymous?: boolean } | null>
  authorize: (
    jwt: string,
    organizationId: string,
    folder: string,
  ) => Promise<Result>
  configuration: () => Promise<Result>
  put: (
    config: UploadConfig,
    key: string,
    file: File,
    cacheControl: string,
    signal: AbortSignal,
  ) => Promise<Response>
  finalize: (input: FinalizeInput) => Promise<FinalizeResult>
  remove: (
    config: UploadConfig,
    key: string,
    signal: AbortSignal,
  ) => Promise<Response>
  randomUUID: () => string
  log: (event: string, attempt?: { key: string; requestId: string }) => void
}

class UploadError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function multipart(request: Request): Promise<FormData> {
  if (
    !/^multipart\/form-data\s*;/i.test(
      request.headers.get('content-type') ?? '',
    )
  )
    throw new UploadError(400, 'Invalid multipart request')
  const length = request.headers.get('content-length')
  if (length && Number(length) > MAX_BODY_SIZE)
    throw new UploadError(413, 'Image too large')
  if (!request.body) throw new UploadError(400, 'Missing body')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_SIZE) {
        await reader.cancel()
        throw new UploadError(413, 'Image too large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return await new Response(bytes, {
      headers: { 'content-type': request.headers.get('content-type')! },
    }).formData()
  } catch {
    throw new UploadError(400, 'Invalid multipart request')
  }
}

async function finalizePhoto(
  dependencies: Dependencies,
  config: UploadConfig,
  input: FinalizeInput,
) {
  const attempt = { key: input.p_object_key, requestId: input.p_request_id }
  const cleanup = async () => {
    try {
      const response = await dependencies.remove(
        config,
        attempt.key,
        AbortSignal.timeout(10_000),
      )
      await response.body?.cancel()
      if (response.ok || response.status === 404) return
    } catch {
      // Reconciliation can retry cleanup using the recorded attempt.
    }
    dependencies.log('visit_photo_cleanup_failed', attempt)
  }
  const result = await dependencies.finalize(input).catch(() => null)
  if (
    result?.data &&
    !result.error &&
    typeof result.data.object_key === 'string' &&
    result.data.request_id === input.p_request_id &&
    result.data.kind === input.p_kind &&
    typeof result.data.public_url === 'string'
  ) {
    if (result.data.object_key !== attempt.key) await cleanup()
    return {
      id: result.data.request_id,
      kind: result.data.kind,
      url: result.data.public_url,
    }
  }

  // These SQL errors guarantee the database transaction rolled back. Gateway,
  // transport, and unrecognized responses can arrive after a successful commit.
  switch (result?.error?.code) {
    case '42501':
      await cleanup()
      throw new UploadError(403, 'Upload forbidden')
    case '23505':
      await cleanup()
      throw new UploadError(409, 'This upload conflicts with an existing photo')
    case '23502':
    case '23503':
    case '23514':
    case '22023':
    case '22P02':
      await cleanup()
      throw new UploadError(400, 'Invalid photo metadata')
    case '40001':
    case '40P01':
      await cleanup()
      throw new UploadError(503, 'Photo could not be saved. Try again.')
    default:
      dependencies.log('visit_photo_finalization_uncertain', attempt)
      throw new UploadError(
        503,
        'Photo save could not be confirmed. Try again.',
      )
  }
}

export function createUploadHandler(dependencies: Dependencies) {
  return async (request: Request): Promise<Response> => {
    const json = (body: unknown, status: number) =>
      Response.json(body, { status, headers: corsHeaders })
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: corsHeaders })
    if (request.method !== 'POST')
      return json({ error: 'Method not allowed' }, 405)
    try {
      const token = /^Bearer\s+(\S+)$/i.exec(
        request.headers.get('authorization') ?? '',
      )?.[1]
      if (!token) throw new UploadError(401, 'Authentication required')
      let user
      try {
        user = await dependencies.authenticate(token)
      } catch {
        throw new UploadError(401, 'Authentication required')
      }
      if (!user || user.is_anonymous)
        throw new UploadError(401, 'Authentication required')
      const form = await multipart(request)
      const organizationId = form.get('organizationId')
      const folder = form.get('folder')
      const file = form.get('file')
      if (
        typeof organizationId !== 'string' ||
        typeof folder !== 'string' ||
        !(file instanceof File)
      )
        throw new UploadError(400, 'Invalid upload fields')
      const target = resolveTarget(organizationId, folder)
      if (!target) throw new UploadError(400, 'Invalid upload target')
      const fields = ['organizationId', 'folder', 'file']
      if (target.visitId) fields.push('kind', 'requestId')
      if (
        [...form.keys()].some((name) => !fields.includes(name)) ||
        fields.some((name) => form.getAll(name).length !== 1)
      )
        throw new UploadError(400, 'Invalid upload fields')
      const kind = form.get('kind')
      const requestId = form.get('requestId')
      const photo: {
        visitId: string
        kind: FinalizeInput['p_kind']
        requestId: string
      } | null =
        target.visitId &&
        (kind === 'before' || kind === 'after') &&
        typeof requestId === 'string' &&
        uuidPattern.test(requestId)
          ? { visitId: target.visitId, kind, requestId }
          : null
      if (target.visitId && !photo)
        throw new UploadError(400, 'Invalid photo fields')
      if (file.size > MAX_FILE_SIZE)
        throw new UploadError(413, 'Image too large')
      if (!file.size) throw new UploadError(400, 'Empty image')
      const extension = await imageExtension(file)
      if (!extension) throw new UploadError(415, 'Unsupported image type')
      const authorization = await dependencies.authorize(
        token,
        organizationId,
        folder,
      )
      if (authorization.error || authorization.data !== organizationId)
        throw new UploadError(403, 'Upload forbidden')
      const configuration = await dependencies.configuration()
      const config = configuration.error
        ? null
        : uploadConfig(configuration.data)
      if (!config)
        throw new UploadError(503, 'Upload configuration unavailable')
      const key = `${folder}/${target.logo ? 'logo' : dependencies.randomUUID()}.${extension}`
      const cacheControl = target.logo
        ? 'no-cache, max-age=0, must-revalidate'
        : 'public, max-age=31536000, immutable'
      let response: Response
      try {
        response = await dependencies.put(
          config,
          key,
          file,
          cacheControl,
          AbortSignal.timeout(20_000),
        )
      } catch {
        throw new UploadError(502, 'Image storage unavailable')
      }
      await response.body?.cancel()
      if (!response.ok) throw new UploadError(502, 'Image storage unavailable')
      const url = new URL(
        `${config.r2_public_base_url.replace(/\/$/, '')}/${key}`,
      )
      if (photo) {
        return json(
          await finalizePhoto(dependencies, config, {
            p_actor_id: user.id,
            p_organization_id: organizationId,
            p_visit_id: photo.visitId,
            p_request_id: photo.requestId,
            p_kind: photo.kind,
            p_object_key: key,
            p_public_url: url.href,
            p_content_type: file.type,
            p_size_bytes: file.size,
          }),
          200,
        )
      }
      if (target.logo) url.searchParams.set('v', dependencies.randomUUID())
      return json(
        {
          key,
          url: url.href,
          organizationId,
          contentType: file.type,
          size: file.size,
        },
        200,
      )
    } catch (error) {
      const status = error instanceof UploadError ? error.status : 502
      if (status >= 500) dependencies.log(`upload_image_failure_${status}`)
      return json(
        {
          error:
            error instanceof UploadError ? error.message : 'Upload unavailable',
        },
        status,
      )
    }
  }
}
