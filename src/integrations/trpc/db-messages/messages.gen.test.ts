import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  MESSAGES_FILE,
  MIGRATIONS_DIR,
  generateDbMessagesModule,
} from './generate'
import { DB_MESSAGES, WITHHELD_DB_MESSAGES } from './messages.gen'

describe('messages.gen.ts', () => {
  it('matches supabase/migrations', async () => {
    const generated = await generateDbMessagesModule(
      MIGRATIONS_DIR,
      MESSAGES_FILE,
    )
    expect(
      generated === readFileSync(MESSAGES_FILE, 'utf8'),
      'messages.gen.ts is out of date with supabase/migrations: run pnpm db:messages and commit the result',
    ).toBe(true)
  })

  it.each([
    ['55000', 'only a sent quote can be pulled back'],
    ['P0002', 'route not found'],
    ['55000', 'this visit is already %'],
    ['22023', 'boundary is larger than % km²'],
  ])('lists %s %s', (sqlstate, format) => {
    expect(DB_MESSAGES).toContainEqual({ sqlstate, format })
  })

  it('withholds exactly the two GeoJSON messages that carry sqlerrm', () => {
    expect(WITHHELD_DB_MESSAGES).toEqual([
      {
        sqlstate: '22023',
        format: 'boundary is not valid GeoJSON: %',
        reason: 'sqlerrm',
      },
      {
        sqlstate: '22023',
        format: 'center is not valid GeoJSON: %',
        reason: 'sqlerrm',
      },
    ])
  })
})
