import { useEffect, useRef, useState } from 'react'

import { MAX_FILE_BYTES, UNREADABLE } from '#/lib/bulk-routes/limits'
import type { ParsedFile } from '#/lib/bulk-routes/parse'
import type { ParseReply, ParseRequest } from '#/lib/bulk-routes/parse.worker'

const TIMEOUT_MS = 30_000

export function newParseWorker() {
  return new Worker(
    new URL('../../lib/bulk-routes/parse.worker.ts', import.meta.url),
    { type: 'module' },
  )
}

type Source = { bytes: Uint8Array; format: ParseRequest['format'] }

type Handlers = {
  onFile: (file: ParsedFile, name: string, format: Source['format']) => void
  onSeparator: (file: ParsedFile) => void
}

const IDLE = {
  /** The name of the file being read. */
  reading: null as string | null,
  /** The separator the file is being read again with. */
  rereading: null as string | null,
  refused: null as string | null,
  separatorFailed: false,
}

/**
 * Parses a chosen file in a Worker. Only the reply to the latest request
 * counts, so a slow answer for an older file or separator is ignored.
 */
export function useParseFile(
  handlers: Handlers,
  createWorker: () => Worker = newParseWorker,
) {
  const [state, setState] = useState(IDLE)
  const latest = useRef(0)
  const worker = useRef<Worker | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const source = useRef<Source | null>(null)
  const on = useRef(handlers)
  useEffect(() => {
    on.current = handlers
  })

  function stop() {
    window.clearTimeout(timer.current)
    worker.current?.terminate()
    worker.current = null
  }
  useEffect(
    () => () => {
      latest.current++
      stop()
    },
    [],
  )

  function send(
    id: number,
    { bytes, format }: Source,
    separator: string | undefined,
    onReply: (reply: ParseReply) => void,
  ) {
    const fail = () => onReply({ id, ok: false, message: UNREADABLE })
    const settle = (answer: () => void) => {
      if (id !== latest.current) return
      latest.current++
      stop()
      answer()
    }
    try {
      const next = createWorker()
      worker.current = next
      next.onmessage = ({ data }: MessageEvent<ParseReply>) => {
        if (data.id === id) settle(() => onReply(data))
      }
      next.onerror = () => settle(fail)
      timer.current = window.setTimeout(() => settle(fail), TIMEOUT_MS)
      // Posting copies the bytes, so they stay here for another separator.
      next.postMessage({ id, format, bytes, separator } satisfies ParseRequest)
    } catch {
      settle(fail)
    }
  }

  async function choose(file: File) {
    stop()
    const id = ++latest.current
    source.current = null
    const refuse = (refused: string) => setState({ ...IDLE, refused })
    const format = /\.csv$/i.test(file.name)
      ? 'csv'
      : /\.xlsx$/i.test(file.name)
        ? 'xlsx'
        : null
    if (!format) return refuse('Choose a .csv or .xlsx file')
    if (file.size > MAX_FILE_BYTES)
      return refuse('This file is larger than 5 MB')
    setState({ ...IDLE, reading: file.name })
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      if (id === latest.current) refuse(UNREADABLE)
      return
    }
    if (id !== latest.current) return
    send(id, { bytes, format }, undefined, (reply) => {
      if (!reply.ok) return refuse(reply.message)
      source.current = { bytes, format }
      setState(IDLE)
      on.current.onFile(reply.file, file.name, format)
    })
  }

  function reparse(separator: string) {
    if (!source.current) return
    stop()
    const id = ++latest.current
    setState({ ...IDLE, rereading: separator })
    send(id, source.current, separator, (reply) => {
      if (!reply.ok) return setState({ ...IDLE, separatorFailed: true })
      setState(IDLE)
      on.current.onSeparator(reply.file)
    })
  }

  return { ...state, choose, reparse }
}
