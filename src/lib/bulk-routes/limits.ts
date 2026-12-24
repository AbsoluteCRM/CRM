/** Limits for bulk route plans. Lengths are counted in code points. */

export const MAX_PLANS = 100
export const MAX_FILE_BYTES = 5 * 1024 * 1024
/** What an xlsx may unpack to. */
export const MAX_UNZIPPED_BYTES = 25 * 1024 * 1024
export const MAX_ROWS = 1000
export const MAX_COLUMNS = 100
export const MAX_NAME_CHARS = 120
export const MAX_HEADER_CHARS = 200
/** A parsed cell is cut here: one past the longest field, so it still shows. */
export const MAX_CELL_CHARS = 1001
export const MAX_ROW_CHARS = 16_000
/** What an ignored cell is cut to in a row over `MAX_ROW_CHARS`. */
export const MAX_IGNORED_CHARS = 80
/** Rows per `appendRows` call. */
export const APPEND_BATCH = 200

export const FIELD_LIMITS = {
  address: 200,
  unit: 100,
  city: 100,
  region: 60,
  postal_code: 20,
  notes: 1000,
} as const

/** The length Postgres' `char_length` gives. */
export function charLength(value: string) {
  return [...value].length
}

/** The first `max` code points, so a surrogate pair is never split. */
export function cutChars(value: string, max: number) {
  return value.length <= max ? value : [...value].slice(0, max).join('')
}

/** Removes what Postgres can't store: NUL and half a surrogate pair. */
export function cleanText(value: string) {
  return value.replace(/\0|\p{Surrogate}/gu, (c) =>
    c === '\0' ? '' : '\uFFFD',
  )
}

// Here and not beside the parser, so a page can use them without loading it.
/** A file with one column: the separator is a character no text holds. */
export const NO_SEPARATOR = '\x1E'
export const UNREADABLE = 'Couldn’t read this file'
