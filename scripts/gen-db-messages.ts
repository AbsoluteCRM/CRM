// Writes src/integrations/trpc/db-messages/messages.gen.ts: the messages our
// SQL functions raise on purpose, read from supabase/migrations. Run it after
// adding or changing a `raise`, and commit the result; a unit test fails
// until you do. See docs/database/decisions/0017-client-visible-database-messages.md.
//
//   pnpm db:messages
import { writeFileSync } from 'node:fs'

import {
  MESSAGES_FILE,
  MIGRATIONS_DIR,
  readMigrations,
  renderDbMessagesModule,
} from '#/integrations/trpc/db-messages/generate'
import {
  RaiseParseError,
  extractRaiseMessages,
} from '#/integrations/trpc/db-messages/extract'

try {
  const result = extractRaiseMessages(readMigrations(MIGRATIONS_DIR))
  writeFileSync(
    MESSAGES_FILE,
    await renderDbMessagesModule(result, MESSAGES_FILE),
  )
  console.log(
    `${result.allowed.length} messages, ${result.withheld.length} withheld → ${MESSAGES_FILE}`,
  )
} catch (error) {
  if (!(error instanceof RaiseParseError)) throw error
  console.error(error.message)
  process.exit(1)
}
