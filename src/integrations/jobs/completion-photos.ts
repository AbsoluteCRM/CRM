import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FunctionsHttpError } from '@supabase/supabase-js'

import { useTRPC } from '#/integrations/trpc/react'
import { createSupabaseBrowserClient } from '#/lib/supabase/client'

export type PhotoKind = 'before' | 'after'
export type CompletionPhoto = { id: string; kind: PhotoKind; url: string }
export type PendingPhoto = { file: File; kind: PhotoKind; requestId: string }

export const photoTypes = 'image/jpeg,image/png,image/webp'
const maxPhotoSize = 10 * 1024 * 1024

export function photoFileError(file: File) {
  if (!file.size) return 'This image is empty. Choose another image.'
  if (file.size > maxPhotoSize)
    return 'Choose an image that is 10 MB or smaller.'
  if (!photoTypes.split(',').includes(file.type))
    return 'Choose a JPEG, PNG, or WebP image. Convert HEIC to JPEG before uploading.'
  return null
}

export function useCompletionPhotos(
  organizationId: string,
  visitId: string,
  viewerId: string,
) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const input = { organizationId, visitId, viewerId }
  const query = useQuery({
    ...trpc.jobs.completionPhotos.queryOptions(input),
    retry: false,
  })

  async function upload({ file, kind, requestId }: PendingPhoto) {
    const body = new FormData()
    body.set('organizationId', organizationId)
    body.set('folder', `visit_completion_photos/${organizationId}/${visitId}`)
    body.set('file', file)
    body.set('kind', kind)
    body.set('requestId', requestId)
    const { error } = await createSupabaseBrowserClient().functions.invoke(
      'upload-image',
      { body },
    )
    if (error) {
      const status =
        error instanceof FunctionsHttpError ? error.context.status : null
      if (status === 401)
        throw new Error('Sign in again before adding this photo.')
      if (status === 403)
        throw new Error('You can no longer add photos to this appointment.')
      if (status === 415)
        throw new Error('Choose a valid JPEG, PNG, or WebP image.')
      if (status === 413)
        throw new Error('Choose an image that is 10 MB or smaller.')
      if (status === 400) throw new Error('Choose another image and try again.')
      if (status === 409)
        throw new Error('Discard this selection and choose the photo again.')
      throw new Error('Couldn’t confirm the photo was saved. Try again.')
    }
    await queryClient.invalidateQueries({
      queryKey: trpc.jobs.completionPhotos.queryKey(input),
      exact: true,
    })
  }

  return { query, upload }
}
