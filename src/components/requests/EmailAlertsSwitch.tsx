import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, TriangleAlert } from 'lucide-react'

import { Btn, Toggle } from '#/components/crm/ui'
import { useTRPC } from '#/integrations/trpc/react'
import { toast } from '#/lib/toast'

const PILL =
  'flex min-h-10 items-center gap-2.5 rounded-full border border-(--line-2) bg-(--paper) py-1.5 pr-2 pl-4 text-[13px] font-semibold text-(--ink)'

const LABEL = 'Email me new requests'

/**
 * The signed-in person's own switch for new request emails. Shows nothing while
 * it loads or while the company switch (Settings) is off.
 */
export default function EmailAlertsSwitch({
  organizationId,
}: {
  organizationId: string
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const keyFor = (id: string) =>
    trpc.requests.alertSettings.queryKey({ organizationId: id })
  const settings = useQuery({
    ...trpc.requests.alertSettings.queryOptions({ organizationId }),
    retry: false,
  })
  const save = useMutation(
    trpc.requests.setAlerts.mutationOptions({
      // Moves at once, and goes back if the save fails.
      onMutate: async (input) => {
        const key = keyFor(input.organizationId)
        await queryClient.cancelQueries({ queryKey: key })
        const previous = queryClient.getQueryData(key)
        queryClient.setQueryData(
          key,
          (current) => current && { ...current, enabled: input.enabled },
        )
        return { previous }
      },
      onError: (_error, input, context) => {
        queryClient.setQueryData(
          keyFor(input.organizationId),
          context?.previous,
        )
        toast("Couldn't change your email alerts", 'warning')
      },
      onSettled: (_data, _error, input) =>
        queryClient.invalidateQueries({
          queryKey: keyFor(input.organizationId),
        }),
    }),
  )

  if (!settings.data) {
    return settings.isError ? (
      <div role="alert" className={PILL}>
        <TriangleAlert className="size-4 text-(--clay)" />
        Couldn’t load email alerts
        <Btn
          variant="outline"
          size="sm"
          onClick={() => void settings.refetch()}
        >
          Try again
        </Btn>
      </div>
    ) : null
  }
  if (!settings.data.companyEnabled) return null

  return (
    // A label, so a click anywhere on the pill works the switch.
    <label className={`${PILL} cursor-pointer`}>
      <Mail className="size-4 text-(--leaf-600)" />
      {LABEL}
      <Toggle
        checked={settings.data.enabled}
        disabled={save.isPending}
        label={LABEL}
        onChange={(enabled) => save.mutate({ organizationId, enabled })}
      />
    </label>
  )
}
