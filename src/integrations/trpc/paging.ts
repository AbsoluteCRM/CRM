import { dbError } from './errors'

/**
 * Rows asked for per request. The Data API silently drops rows past its
 * `max_rows` (1,000 by default), and may be set lower than this.
 */
const PAGE_ROWS = 500
/** Sorts before every real id, so the first page needs no special case. */
const FIRST = '00000000-0000-0000-0000-000000000000'

type Page<T> = {
  data: Array<T> | null
  error: Parameters<typeof dbError>[0] | null
}

/**
 * Every row of a query that can pass the row cap, in id order. `query` builds
 * a fresh query for each page and must select `id`. Pages follow the id, which
 * never changes, so a row edited between pages is neither skipped nor repeated.
 * Only an empty page ends the read, because a short one may just be capped.
 */
export async function allRows<T extends { id: string }>(
  query: () => {
    gt: (
      column: 'id',
      value: string,
    ) => {
      order: (column: 'id') => {
        limit: (count: number) => PromiseLike<Page<T>>
      }
    }
  },
): Promise<Array<T>> {
  const rows: Array<T> = []
  let after = FIRST
  for (;;) {
    const { data, error } = await query()
      .gt('id', after)
      .order('id')
      .limit(PAGE_ROWS)
    if (error) throw dbError(error)
    if (!data?.length) return rows
    rows.push(...data)
    after = data[data.length - 1].id
  }
}
