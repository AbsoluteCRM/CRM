/** Parses a file off the main thread. */
import { FileRefused, UNREADABLE, parseCsv, parseXlsx } from './parse'
import type { ParsedFile } from './parse'

export type ParseRequest = {
  id: number
  format: 'csv' | 'xlsx'
  bytes: Uint8Array
  separator?: string
}

export type ParseReply =
  | { id: number; ok: true; file: ParsedFile }
  | { id: number; ok: false; message: string }

// `tsconfig.json` has no WebWorker lib.
const worker = self as unknown as {
  onmessage: ((event: { data: ParseRequest }) => Promise<void>) | null
  postMessage: (reply: ParseReply) => void
}

worker.onmessage = async ({ data: { id, format, bytes, separator } }) => {
  try {
    const file =
      format === 'csv' ? parseCsv(bytes, separator) : await parseXlsx(bytes)
    worker.postMessage({ id, ok: true, file })
  } catch (error) {
    worker.postMessage({
      id,
      ok: false,
      message: error instanceof FileRefused ? error.message : UNREADABLE,
    })
  }
}
