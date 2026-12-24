import { useMutation, useQueryClient } from '@tanstack/react-query'

import { Alert, Btn, Modal } from '#/components/crm/ui'
import { useTRPC } from '#/integrations/trpc/react'

/** Asks before deleting a list and its stops. */
export default function DeleteListModal({
  organizationId,
  list,
  onClose,
  onDeleted,
}: {
  organizationId: string
  list: { id: string; name: string; stored: number }
  onClose: () => void
  onDeleted?: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const remove = useMutation(
    trpc.bulkRoutes.delete.mutationOptions({
      networkMode: 'always',
      // The row is gone before the dialog closes.
      onSuccess: () =>
        queryClient.invalidateQueries(trpc.bulkRoutes.list.queryFilter()),
    }),
  )

  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${list.name}?`}
      width={440}
      footer={
        <>
          <Btn variant="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(
                { organizationId, planId: list.id },
                {
                  onSuccess: () => {
                    onClose()
                    onDeleted?.()
                  },
                },
              )
            }
          >
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </Btn>
        </>
      }
    >
      {remove.isError && (
        <Alert
          tone="danger"
          className="mb-4"
          title="Couldn’t delete the list"
        />
      )}
      <p className="text-sm text-(--ink-2)">
        {list.stored === 1
          ? 'Its 1 stop is deleted too.'
          : `Its ${list.stored.toLocaleString('en-CA')} stops are deleted too.`}
      </p>
    </Modal>
  )
}
