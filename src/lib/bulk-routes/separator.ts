/** Guesses what separates the fields of a CSV file. */
import Papa from 'papaparse'

import { isAddressHeader } from './columns'

/** A file with one column: the separator is a character no text holds. */
export const NO_SEPARATOR: string = Papa.RECORD_SEP

const CANDIDATES = [',', ';', '\t', '|']

/**
 * Excel's `sep=<char>` first line, quoted or not, and the text after it. Null
 * when the first line is an ordinary row.
 */
export function sepLine(text: string) {
  const match = /^("?)sep=([^\r\n])\1(\r\n|\r|\n|$)/i.exec(text)
  if (!match || Papa.BAD_DELIMITERS.includes(match[2])) return null
  return { separator: match[2], rest: text.slice(match[0].length) }
}

/** The first rows that aren't blank. Papaparse's `preview` counts blank ones. */
function firstRows(text: string, delimiter: string, max: number) {
  const rows: Array<Array<string>> = []
  Papa.parse<Array<string>>(text, {
    delimiter,
    step: (result, parser) => {
      if (result.data.some((cell) => cell.trim())) rows.push(result.data)
      if (rows.length >= max) parser.abort()
    },
  })
  return rows
}

export function separatorOf(text: string): string {
  const said = sepLine(text)
  if (said) return said.separator

  const body = text.replace(/^\s*[\r\n]/, '')
  const fields = (delimiter: string) =>
    firstRows(body, delimiter, 1)[0]?.length ?? 0
  const widest = (delimiters: Array<string>) =>
    delimiters.reduce((a, b) => (fields(b) > fields(a) ? b : a))

  // Before papaparse's guess, which picks a comma when addresses hold them.
  const best = widest([';', '\t', '|'])
  if (fields(best) >= 2) {
    const rows = firstRows(body, best, 10)
    if (rows.filter((row) => row.length > 1).length > rows.length / 2)
      return best
  }
  const unsplit = CANDIDATES.every((delimiter) => fields(delimiter) < 2)
  if (
    unsplit &&
    isAddressHeader(firstRows(body, NO_SEPARATOR, 1)[0]?.[0] ?? '')
  )
    return NO_SEPARATOR

  const guess = Papa.parse<Array<string>>(body, {
    delimitersToGuess: CANDIDATES,
    skipEmptyLines: 'greedy',
    preview: 10,
  })
  if (!guess.errors.some((error) => error.code === 'UndetectableDelimiter'))
    return guess.meta.delimiter
  const fallback = widest(CANDIDATES)
  return fields(fallback) > 1 ? fallback : NO_SEPARATOR
}
