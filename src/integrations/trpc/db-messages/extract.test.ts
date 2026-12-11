import { describe, expect, it } from 'vitest'

import { RaiseParseError, extractRaiseMessages } from './extract'

const extract = (sql: string, name = 'm.sql') =>
  extractRaiseMessages([{ name, sql }])

// The RaiseParseError a migration throws, or undefined.
function parseError(sql: string) {
  try {
    extract(sql)
  } catch (error) {
    if (error instanceof RaiseParseError) return error
    throw error
  }
  return undefined
}

const fn = (body: string) => `create function f() returns void
language plpgsql as $$
begin
  ${body}
end;
$$;
`

describe('extractRaiseMessages', () => {
  it('records raise exception with its errcode', () => {
    expect(
      extract(fn("raise exception 'quote not found' using errcode = 'P0002';")),
    ).toEqual({
      allowed: [{ sqlstate: 'P0002', format: 'quote not found' }],
      withheld: [],
    })
  })

  it('defaults the level to exception and the SQLSTATE to P0001', () => {
    expect(extract(fn("raise 'portal_closed';")).allowed).toEqual([
      { sqlstate: 'P0001', format: 'portal_closed' },
    ])
    expect(extract(fn("raise exception 'portal_closed';")).allowed).toEqual([
      { sqlstate: 'P0001', format: 'portal_closed' },
    ])
  })

  it.each(['debug', 'log', 'info', 'notice', 'warning'])(
    'ignores raise %s',
    (level) => {
      expect(
        extract(fn(`raise ${level} 'loud: %', x using errcode = '22023';`)),
      ).toEqual({ allowed: [], withheld: [] })
    },
  )

  it('ignores a bare raise', () => {
    expect(
      extract(fn("exception when sqlstate '22023' then raise;")).allowed,
    ).toEqual([])
  })

  it('reads values and other using options', () => {
    expect(
      extract(
        fn(
          "raise exception 'boundary has more than % vertices', f(a, b) using errcode = '22023', hint = 'simplify it', detail = x;",
        ),
      ).allowed,
    ).toEqual([
      { sqlstate: '22023', format: 'boundary has more than % vertices' },
    ])
  })

  it('counts values at depth 0 of (…) and […]', () => {
    expect(
      extract(
        fn(
          "raise exception 'a % b %', f(a, b), array[c, d] using errcode = '22023';",
        ),
      ).allowed,
    ).toEqual([{ sqlstate: '22023', format: 'a % b %' }])
  })

  it('treats %% as a literal percent, not a value', () => {
    expect(
      extract(fn("raise exception '100%% of %', x using errcode = '22023';"))
        .allowed,
    ).toEqual([{ sqlstate: '22023', format: '100%% of %' }])
  })

  it("decodes '' in the format", () => {
    expect(
      extract(fn("raise exception 'can''t do that' using errcode = '55000';"))
        .allowed,
    ).toEqual([{ sqlstate: '55000', format: "can't do that" }])
  })

  it('reads a ; inside the format literal', () => {
    expect(
      extract(fn("raise exception 'one; two' using errcode = '55000';"))
        .allowed,
    ).toEqual([{ sqlstate: '55000', format: 'one; two' }])
  })

  it('reads pg_dump-style upper case', () => {
    expect(
      extract(fn("RAISE EXCEPTION 'route not found' USING ERRCODE = 'P0002';"))
        .allowed,
    ).toEqual([{ sqlstate: 'P0002', format: 'route not found' }])
  })

  it('ignores raise inside comments and literals, and identifiers like raise_count', () => {
    expect(
      extract(`-- raise exception 'in a line comment';
/* raise exception 'in a /* nested */ block comment'; */
comment on function f() is 'raise exception ''in a literal''';
select "raise" from t;
select raise_count, max_raise from t;
`),
    ).toEqual({ allowed: [], withheld: [] })
  })

  it('withholds raises whose values carry sqlerrm or sqlstate', () => {
    expect(
      extract(
        fn(`begin
    perform x();
  exception when others then
    raise exception 'boundary is not valid GeoJSON: %', sqlerrm using errcode = '22023';
  end;
  raise exception 'failed with %', SQLSTATE using errcode = '22023';`),
      ),
    ).toEqual({
      allowed: [],
      withheld: [
        {
          sqlstate: '22023',
          format: 'boundary is not valid GeoJSON: %',
          reason: 'sqlerrm',
        },
        { sqlstate: '22023', format: 'failed with %', reason: 'sqlstate' },
      ],
    })
  })

  it('never allows a format that is also raised with sqlerrm', () => {
    expect(
      extract(
        fn(`raise exception 'bad: %', x using errcode = '22023';
  raise exception 'bad: %', sqlerrm using errcode = '22023';`),
      ),
    ).toEqual({
      allowed: [],
      withheld: [{ sqlstate: '22023', format: 'bad: %', reason: 'sqlerrm' }],
    })
  })

  it('allows sqlerrm in the values of a raise warning', () => {
    expect(
      extract(fn("raise warning 'failed: % (%)', sqlerrm, sqlstate;")),
    ).toEqual({ allowed: [], withheld: [] })
  })

  it('allows sqlstate outside a raise', () => {
    expect(
      parseError(fn("exception when sqlstate '22023' then raise;")),
    ).toBeUndefined()
  })

  it("reads time'12:00' as a plain literal, not an E'…' string", () => {
    expect(
      extract(
        fn(
          "perform time'12:00'; raise exception 'late' using errcode = '55000';",
        ),
      ).allowed,
    ).toEqual([{ sqlstate: '55000', format: 'late' }])
  })

  it("reads backslash escapes in E'…' literals outside a raise", () => {
    expect(
      extract(
        fn(
          "perform E'it\\'s'; raise exception 'after' using errcode = '55000';",
        ),
      ).allowed,
    ).toEqual([{ sqlstate: '55000', format: 'after' }])
  })

  it('deduplicates across files and sorts the same whatever the file order', () => {
    const a = {
      name: 'a.sql',
      sql: fn(`raise exception 'z thing' using errcode = '55000';
  raise exception 'route not found' using errcode = 'P0002';`),
    }
    const b = {
      name: 'b.sql',
      sql: fn(`raise exception 'route not found' using errcode = 'P0002';
  raise exception 'a thing' using errcode = '55000';
  raise exception 'B thing' using errcode = '55000';`),
    }
    const expected = [
      { sqlstate: '55000', format: 'B thing' },
      { sqlstate: '55000', format: 'a thing' },
      { sqlstate: '55000', format: 'z thing' },
      { sqlstate: 'P0002', format: 'route not found' },
    ]
    expect(extractRaiseMessages([a, b]).allowed).toEqual(expected)
    expect(extractRaiseMessages([b, a]).allowed).toEqual(expected)
  })

  it.each([
    [
      "an E'…' format",
      "raise exception E'bad\\n' using errcode = '22023';",
      /escape-string/,
    ],
    [
      'using message =',
      "raise exception using message = 'x', errcode = '22023';",
      /can't read the raise's message/,
    ],
    [
      'a sqlstate instead of a level',
      "raise sqlstate '22023';",
      /can't read the raise's message/,
    ],
    [
      'a condition name',
      'raise division_by_zero;',
      /can't read the raise's message/,
    ],
    [
      'a variable',
      "raise exception msg using errcode = '22023';",
      /can't read the raise's message/,
    ],
    [
      'format()',
      "raise exception format('x %s', y);",
      /can't read the raise's message/,
    ],
    [
      'concatenation',
      "raise exception 'x' || y using errcode = '22023';",
      /can't read the raise's message/,
    ],
    [
      'too few values',
      "raise exception 'a % b %', x using errcode = '22023';",
      /2 % placeholders but the raise gives 1 values/,
    ],
    [
      'too many values',
      "raise exception 'a', x using errcode = '22023';",
      /0 % placeholders but the raise gives 1 values/,
    ],
    [
      'an empty value',
      "raise exception 'a %', using errcode = '22023';",
      /empty value/,
    ],
    [
      'a condition name as errcode',
      "raise exception 'dup' using errcode = 'unique_violation';",
      /errcode must be one 5-character SQLSTATE/,
    ],
    [
      'a variable as errcode',
      "raise exception 'dup' using errcode = code;",
      /errcode must be one 5-character SQLSTATE/,
    ],
    [
      'using message after the format',
      "raise exception 'dup' using message = 'other';",
      /using message = isn't supported/,
    ],
    [
      'an unknown option',
      "raise exception 'dup' using colour = 'red';",
      /unknown raise option "colour"/,
    ],
    [
      'sqlerrm assigned to a variable',
      'exception when others then v := sqlerrm;',
      /sqlerrm outside a raise's values/,
    ],
    [
      'sqlerrm selected into a variable',
      'exception when others then select sqlerrm into v;',
      /sqlerrm outside a raise's values/,
    ],
    [
      'sqlerrm in a raise option',
      "raise exception 'failed' using errcode = '22023', detail = sqlerrm;",
      /sqlerrm in a raise option/,
    ],
    [
      'get stacked diagnostics',
      'exception when others then get stacked diagnostics v = message_text;',
      /get stacked diagnostics/,
    ],
  ])('throws on %s', (_, body, reason) => {
    const error = parseError(fn(body))
    expect(error).toBeInstanceOf(RaiseParseError)
    expect(error?.message).toMatch(reason)
  })

  it('names the file and line of the raise', () => {
    const error = parseError(fn("raise exception format('x %s', y);"))
    expect(error).toMatchObject({ file: 'm.sql', line: 4 })
    expect(error?.message).toMatch(/^m\.sql:4: /)
  })

  it.each([
    ['string literal', "select 1;\nselect 'never closed;\nselect 2;"],
    ['quoted identifier', 'select 1;\nselect "never closed;\nselect 2;'],
    ['block comment', 'select 1;\n/* never /* closed */\nselect 2;'],
  ])('throws on an unterminated %s with the line it opened', (_, sql) => {
    expect(parseError(sql)).toMatchObject({ file: 'm.sql', line: 2 })
  })

  it('throws on a raise with no closing ;', () => {
    expect(parseError("select 1;\nraise exception 'x'")).toMatchObject({
      line: 2,
    })
  })
})
