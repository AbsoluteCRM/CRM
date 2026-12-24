import { CircleCheck, FileSpreadsheet, LoaderCircle } from 'lucide-react'

import {
  Alert,
  Btn,
  Card,
  EmptyState,
  Segmented,
  SelectInput,
  ShowMore,
  Toggle,
} from '#/components/crm/ui'
import { ROLES, ROLE_LABELS } from '#/lib/bulk-routes/columns'
import { NO_SEPARATOR } from '#/lib/bulk-routes/limits'
import { cn } from '#/lib/utils'
import RowStatus from './RowStatus'
import type { Role } from '#/lib/bulk-routes/columns'
import type { Loaded, Preview, PreviewFilter } from './preview'

const FIRST_ROWS = 20
export const PAGE_ROWS = 100

const SEPARATORS = [
  [',', 'Comma'],
  [';', 'Semicolon'],
  ['\t', 'Tab'],
  ['|', 'Vertical bar'],
] as const

export const isListedSeparator = (separator: string) =>
  separator === NO_SEPARATOR ||
  SEPARATORS.some(([value]) => value === separator)

/** The file as it was read: how to read it, and the rows it gives. */
export default function ColumnPreview({
  loaded,
  preview,
  rereading,
  separatorFailed,
  onChooseFile,
  onSeparator,
  onSheet,
  onHeader,
  onRole,
  onFilter,
  onMore,
}: {
  loaded: Loaded
  preview: Preview
  rereading: string | null
  separatorFailed: boolean
  onChooseFile: () => void
  onSeparator: (separator: string) => void
  onSheet: (sheet: number) => void
  onHeader: (header: boolean) => void
  onRole: (column: number, role: Role) => void
  onFilter: (filter: PreviewFilter) => void
  onMore: () => void
}) {
  const { headers, mapping, judged, stops } = preview
  const { sheets, separator } = loaded.parsed
  const filter = judged ? loaded.filter : 'first'
  const matching =
    filter === 'first' ? stops.slice(0, FIRST_ROWS) : preview[filter]
  const shown = matching.slice(0, loaded.shown)

  return (
    <Card className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--line) px-5 py-4">
        <p className="flex min-w-0 items-center gap-2 text-[15px] font-bold">
          <FileSpreadsheet className="size-4 shrink-0 text-(--leaf-600)" />
          <span className="truncate">{loaded.fileName}</span>
        </p>
        <Btn variant="outline" size="sm" onClick={onChooseFile}>
          Change file
        </Btn>
      </div>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-5 pt-4">
        {sheets.length > 1 && (
          <Picker id="plan-sheet" label="Sheet">
            <SelectInput
              id="plan-sheet"
              value={loaded.sheet}
              onChange={(e) => onSheet(Number(e.target.value))}
            >
              {sheets.map((sheet, i) => (
                <option key={i} value={i}>
                  {sheet.name}
                </option>
              ))}
            </SelectInput>
          </Picker>
        )}
        {loaded.isCsv && separator !== null && (
          <Picker id="plan-separator" label="Separator">
            <SelectInput
              id="plan-separator"
              value={rereading ?? separator}
              disabled={rereading !== null}
              onChange={(e) => onSeparator(e.target.value)}
            >
              {SEPARATORS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
              {loaded.other !== null && (
                <option value={loaded.other}>Other ({loaded.other})</option>
              )}
              <option value={NO_SEPARATOR}>None</option>
            </SelectInput>
          </Picker>
        )}
        <label className="flex h-10 cursor-pointer items-center gap-2.5 text-[13px] font-semibold text-(--ink-2)">
          <Toggle
            checked={loaded.header}
            onChange={onHeader}
            label="Header row"
            disabled={rereading !== null}
          />
          Header row
        </label>
      </div>
      {separatorFailed && (
        <div className="px-5 pt-4">
          <Alert
            tone="danger"
            title="Couldn’t read the file with that separator"
          />
        </div>
      )}
      {rereading !== null ? (
        <p
          role="status"
          className="flex items-center justify-center gap-2 px-5 py-20 text-sm font-semibold text-(--ink-2)"
        >
          <LoaderCircle className="size-4 animate-spin" />
          Reading…
        </p>
      ) : (
        <>
          {judged && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
              <div className="crm-scroll max-w-full overflow-x-auto">
                <Segmented
                  value={filter}
                  onChange={onFilter}
                  options={[
                    { value: 'first', label: 'First 20' },
                    {
                      value: 'problems',
                      label: 'Problems',
                      count: preview.problems.length,
                    },
                    {
                      value: 'duplicates',
                      label: 'Duplicates',
                      count: preview.duplicates.length,
                    },
                  ]}
                />
              </div>
              <p
                role="status"
                className="text-[13px] font-semibold text-(--ink-2)"
              >
                {preview.ready.toLocaleString('en-CA')} ready
              </p>
            </div>
          )}
          <div className="mt-4 border-t border-(--line)">
            {matching.length === 0 && filter !== 'first' ? (
              <EmptyState
                icon={CircleCheck}
                title={filter === 'problems' ? 'No problems' : 'No duplicates'}
              />
            ) : (
              <div className="crm-scroll overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="align-bottom">
                      <Heading className="pr-3 pl-5">Row</Heading>
                      {judged && <Heading className="px-3">Result</Heading>}
                      {headers.map((header, i) => (
                        <th key={i} scope="col" className="px-2 py-3">
                          <div className="w-36 font-normal">
                            <SelectInput
                              aria-label={`Use for ${header}`}
                              value={mapping.roles[i]}
                              onChange={(e) =>
                                onRole(i, e.target.value as Role)
                              }
                            >
                              {ROLES.map((role) => (
                                <option key={role} value={role}>
                                  {ROLE_LABELS[role]}
                                </option>
                              ))}
                            </SelectInput>
                            <span
                              className={cn(
                                'mt-1.5 block truncate px-1 text-xs font-semibold',
                                mapping.roles[i] === 'ignore'
                                  ? 'text-(--ink-3)'
                                  : 'text-(--ink-2)',
                              )}
                            >
                              {header}
                            </span>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => (
                      <tr
                        key={row.sourceRow}
                        className="border-t border-(--line)"
                      >
                        <td className="py-2.5 pr-3 pl-5 text-(--ink-3) tabular-nums">
                          {row.sourceRow}
                        </td>
                        {judged && (
                          <td className="px-3 py-2.5">
                            <RowStatus
                              reason={row.reason}
                              duplicateOf={row.duplicateOf}
                            />
                          </td>
                        )}
                        {headers.map((_, i) => (
                          <td key={i} className="px-3 py-2.5">
                            <span
                              className={cn(
                                'block max-w-[360px] truncate',
                                mapping.roles[i] === 'ignore'
                                  ? 'text-(--ink-3)'
                                  : 'text-(--ink)',
                              )}
                            >
                              {row.cells[i] ?? ''}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {shown.length < matching.length && (
            <div className="border-t border-(--line) px-5 pb-4">
              <ShowMore
                shown={shown.length}
                total={matching.length}
                onMore={onMore}
              />
            </div>
          )}
        </>
      )}
    </Card>
  )
}

function Picker({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex w-44 flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-(--ink-2)">
        {label}
      </label>
      {children}
    </div>
  )
}

function Heading({
  className,
  children,
}: {
  className: string
  children: React.ReactNode
}) {
  return (
    <th
      scope="col"
      className={cn(
        'py-3 text-xs font-semibold tracking-wide text-(--ink-3) uppercase',
        className,
      )}
    >
      {children}
    </th>
  )
}
