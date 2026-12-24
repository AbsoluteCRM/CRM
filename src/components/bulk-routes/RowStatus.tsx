import { Check } from 'lucide-react'

import { cn } from '#/lib/utils'

/** A usable row, what is wrong with it, or the row it repeats. */
export default function RowStatus({
  reason,
  duplicateOf,
}: {
  reason: string | null
  duplicateOf: number | null
}) {
  if (reason === null && duplicateOf === null)
    return (
      <Check
        role="img"
        aria-label="Ready"
        className="size-4 text-(--leaf-600)"
      />
    )
  return (
    <span
      className={cn(
        'block w-32 text-[13px] font-semibold sm:w-44',
        reason === null ? 'text-(--sun)' : 'text-(--clay)',
      )}
    >
      {reason ?? `Same address as row ${duplicateOf}`}
    </span>
  )
}
