import type { ReactNode } from 'react'

export function RoutePanel({
  title,
  children,
  footer,
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className="space-y-5 rounded-2xl border border-(--line) bg-white p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="crm-display text-xl font-semibold break-words">
          {title}
        </h2>
        {footer && <div className="flex flex-wrap gap-2">{footer}</div>}
      </div>
      {children}
    </section>
  )
}
