import type { DbMessage, WithheldDbMessage } from './types'

// Reads every `raise` in the migrations and lists the messages our SQL
// functions raise on purpose, with their SQLSTATE. A small lexer, not a SQL
// parser: it knows literals, quoted identifiers and comments, and treats
// dollar-quoted function bodies as code. Anything it can't read fully throws
// a RaiseParseError naming file:line, so no raise is ever skipped. See
// docs/database/decisions/0017-client-visible-database-messages.md.

export class RaiseParseError extends Error {
  readonly file: string
  readonly line: number

  constructor(file: string, line: number, reason: string) {
    super(`${file}:${line}: ${reason}`)
    this.name = 'RaiseParseError'
    this.file = file
    this.line = line
  }
}

type Token =
  | { kind: 'word'; text: string; line: number; end: number }
  | { kind: 'string'; value: string; escape: boolean; line: number }
  | { kind: 'ident'; line: number }
  | { kind: 'punct'; text: string; line: number }

const IDENT_CHAR = /[A-Za-z0-9_$]/
const LEVELS = new Set([
  'debug',
  'log',
  'info',
  'notice',
  'warning',
  'exception',
])
const IGNORED_OPTIONS = new Set([
  'detail',
  'hint',
  'column',
  'constraint',
  'datatype',
  'table',
  'schema',
])
const SQLSTATE = /^[0-9A-Z]{5}$/
const RAISE_FORM =
  "write raise exception '<text>' [, values] using errcode = '<SQLSTATE>'"
const POSTGRES_TEXT =
  'can carry Postgres error text into a message a client may see (ADR 0017)'

function tokenize(file: string, sql: string): Token[] {
  const tokens: Token[] = []
  let line = 1
  let i = 0

  // Advances past one character, counting lines.
  const step = () => {
    if (sql[i] === '\n') line++
    i++
  }

  while (i < sql.length) {
    const c = sql[i]
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
    } else if (c === '/' && sql[i + 1] === '*') {
      const opened = line
      let depth = 0
      do {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++
          i += 2
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--
          i += 2
        } else step()
      } while (depth > 0 && i < sql.length)
      if (depth > 0)
        throw new RaiseParseError(file, opened, 'unterminated block comment')
    } else if (c === "'") {
      const opened = line
      // E'…' only when the E is a whole word that ends right at the quote.
      const prev = tokens.at(-1)
      const escape =
        prev?.kind === 'word' && prev.end === i && /^[eE]$/.test(prev.text)
      if (escape) tokens.pop()
      let value = ''
      i++
      for (;;) {
        if (i >= sql.length)
          throw new RaiseParseError(file, opened, 'unterminated string literal')
        if (escape && sql[i] === '\\' && i + 1 < sql.length) {
          step()
          value += sql[i]
          step()
        } else if (sql[i] === "'" && sql[i + 1] === "'") {
          value += "'"
          i += 2
        } else if (sql[i] === "'") {
          i++
          break
        } else {
          value += sql[i]
          step()
        }
      }
      tokens.push({ kind: 'string', value, escape, line: opened })
    } else if (c === '"') {
      const opened = line
      i++
      for (;;) {
        if (i >= sql.length)
          throw new RaiseParseError(
            file,
            opened,
            'unterminated quoted identifier',
          )
        if (sql[i] === '"' && sql[i + 1] === '"') i += 2
        else if (sql[i] === '"') {
          i++
          break
        } else step()
      }
      tokens.push({ kind: 'ident', line: opened })
    } else if (IDENT_CHAR.test(c)) {
      const start = i
      while (i < sql.length && IDENT_CHAR.test(sql[i])) i++
      tokens.push({ kind: 'word', text: sql.slice(start, i), line, end: i })
    } else {
      if (!/\s/.test(c)) tokens.push({ kind: 'punct', text: c, line })
      step()
    }
  }
  return tokens
}

const isWord = (token: Token | undefined, word: string) =>
  token?.kind === 'word' && token.text.toLowerCase() === word

const isPunct = (token: Token | undefined, text: string) =>
  token?.kind === 'punct' && token.text === text

// Splits tokens on commas outside (…) and […].
function splitTopLevel(file: string, line: number, tokens: Token[]): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  for (const token of tokens) {
    if (isPunct(token, '(') || isPunct(token, '[')) depth++
    if (isPunct(token, ')') || isPunct(token, ']')) depth--
    if (depth < 0)
      throw new RaiseParseError(file, line, 'unbalanced brackets in raise')
    if (depth === 0 && isPunct(token, ',')) parts.push([])
    else parts[parts.length - 1].push(token)
  }
  if (depth !== 0)
    throw new RaiseParseError(file, line, 'unbalanced brackets in raise')
  return parts
}

function countPlaceholders(format: string) {
  let count = 0
  for (let i = 0; i < format.length; i++) {
    if (format[i] !== '%') continue
    if (format[i + 1] === '%') i++
    else count++
  }
  return count
}

type Raise =
  | { kind: 'ignored' }
  | { kind: 'allowed'; message: DbMessage }
  | { kind: 'withheld'; message: WithheldDbMessage }

// Reads one raise statement: `body` is everything between `raise` and `;`.
function parseRaise(file: string, line: number, body: Token[]): Raise {
  if (body.length === 0) return { kind: 'ignored' } // `raise;` re-raises

  let level = 'exception'
  let rest = body
  const first = body[0]
  if (first.kind === 'word' && LEVELS.has(first.text.toLowerCase())) {
    level = first.text.toLowerCase()
    rest = body.slice(1)
  }

  let depth = 0
  let usingAt = -1
  rest.forEach((token, index) => {
    if (isPunct(token, '(') || isPunct(token, '[')) depth++
    if (isPunct(token, ')') || isPunct(token, ']')) depth--
    if (usingAt < 0 && depth === 0 && isWord(token, 'using')) usingAt = index
  })
  const head = usingAt < 0 ? rest : rest.slice(0, usingAt)
  const using = usingAt < 0 ? [] : rest.slice(usingAt + 1)

  const sqlerrmInUsing = using.find((token) => isWord(token, 'sqlerrm'))
  if (sqlerrmInUsing)
    throw new RaiseParseError(
      file,
      sqlerrmInUsing.line,
      `sqlerrm in a raise option ${POSTGRES_TEXT}`,
    )

  if (level !== 'exception') return { kind: 'ignored' } // never aborts

  const format = head.at(0)
  if (format?.kind === 'string' && format.escape)
    throw new RaiseParseError(
      file,
      line,
      `escape-string (E'…') formats aren't supported; ${RAISE_FORM}`,
    )
  if (format?.kind !== 'string' || (head.length > 1 && !isPunct(head[1], ',')))
    throw new RaiseParseError(
      file,
      line,
      `can't read the raise's message; ${RAISE_FORM}`,
    )

  const args = head.length > 1 ? splitTopLevel(file, line, head.slice(2)) : []
  if (args.some((arg) => arg.length === 0))
    throw new RaiseParseError(file, line, 'empty value in the raise')
  const placeholders = countPlaceholders(format.value)
  if (args.length !== placeholders)
    throw new RaiseParseError(
      file,
      line,
      `the format has ${placeholders} % placeholders but the raise gives ${args.length} values`,
    )

  let sqlstate = 'P0001'
  let errcodeSeen = false
  if (usingAt >= 0) {
    for (const option of splitTopLevel(file, line, using)) {
      const name = option.at(0)
      const equals = option.at(1)
      const value = option.slice(2)
      if (name?.kind !== 'word' || !isPunct(equals, '=') || value.length === 0)
        throw new RaiseParseError(
          file,
          line,
          `can't read the raise's using options; ${RAISE_FORM}`,
        )
      const key = name.text.toLowerCase()
      if (key === 'errcode') {
        const [code, ...extra] = value
        if (
          errcodeSeen ||
          code.kind !== 'string' ||
          code.escape ||
          extra.length > 0 ||
          !SQLSTATE.test(code.value)
        )
          throw new RaiseParseError(
            file,
            line,
            "errcode must be one 5-character SQLSTATE literal such as '22023'",
          )
        errcodeSeen = true
        sqlstate = code.value
      } else if (key === 'message') {
        throw new RaiseParseError(
          file,
          line,
          `using message = isn't supported; ${RAISE_FORM}`,
        )
      } else if (!IGNORED_OPTIONS.has(key)) {
        throw new RaiseParseError(
          file,
          line,
          `unknown raise option "${name.text}"`,
        )
      }
    }
  }

  const message = { sqlstate, format: format.value }
  const argTokens = args.flat()
  if (argTokens.some((token) => isWord(token, 'sqlerrm')))
    return { kind: 'withheld', message: { ...message, reason: 'sqlerrm' } }
  if (argTokens.some((token) => isWord(token, 'sqlstate')))
    return { kind: 'withheld', message: { ...message, reason: 'sqlstate' } }
  return { kind: 'allowed', message }
}

function scanFile(
  file: string,
  sql: string,
  allowed: Map<string, DbMessage>,
  withheld: Map<string, WithheldDbMessage>,
) {
  const tokens = tokenize(file, sql)
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    if (isWord(token, 'raise')) {
      let end = i + 1
      while (end < tokens.length && !isPunct(tokens[end], ';')) end++
      if (end >= tokens.length)
        throw new RaiseParseError(file, token.line, 'raise without a closing ;')
      const raise = parseRaise(file, token.line, tokens.slice(i + 1, end))
      if (raise.kind === 'allowed')
        allowed.set(key(raise.message), raise.message)
      if (raise.kind === 'withheld')
        withheld.set(
          `${key(raise.message)}\n${raise.message.reason}`,
          raise.message,
        )
      i = end + 1
      continue
    }
    if (isWord(token, 'sqlerrm'))
      throw new RaiseParseError(
        file,
        token.line,
        `sqlerrm outside a raise's values ${POSTGRES_TEXT}`,
      )
    if (
      isWord(token, 'get') &&
      isWord(tokens[i + 1], 'stacked') &&
      isWord(tokens[i + 2], 'diagnostics')
    )
      throw new RaiseParseError(
        file,
        token.line,
        `get stacked diagnostics ${POSTGRES_TEXT}`,
      )
    i++
  }
}

const key = (message: DbMessage) => `${message.sqlstate}\n${message.format}`

// Plain code-unit order, so the output never depends on the locale.
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function sorted<T extends DbMessage>(messages: Iterable<T>) {
  return [...messages].sort(
    (a, b) =>
      compare(a.sqlstate, b.sqlstate) ||
      compare(a.format, b.format) ||
      compare(
        'reason' in a ? String(a.reason) : '',
        'reason' in b ? String(b.reason) : '',
      ),
  )
}

export function extractRaiseMessages(
  files: ReadonlyArray<{ name: string; sql: string }>,
): { allowed: DbMessage[]; withheld: WithheldDbMessage[] } {
  const allowed = new Map<string, DbMessage>()
  const withheld = new Map<string, WithheldDbMessage>()
  for (const { name, sql } of files) scanFile(name, sql, allowed, withheld)
  // A format that is ever raised with Postgres text is never shown.
  for (const message of withheld.values()) allowed.delete(key(message))
  return {
    allowed: sorted(allowed.values()),
    withheld: sorted(withheld.values()),
  }
}
