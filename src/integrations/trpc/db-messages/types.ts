// A message one of our SQL functions raises: its SQLSTATE and its format
// string, where `%` is a value PL/pgSQL fills in and `%%` is a literal `%`.
export type DbMessage = { sqlstate: string; format: string }

// A message raised with Postgres error text in a value, never shown to clients.
export type WithheldDbMessage = DbMessage & { reason: 'sqlerrm' | 'sqlstate' }
