import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { TRPCClientError } from '@trpc/client'
import type { inferRouterInputs } from '@trpc/server'

import { useTRPC } from '#/integrations/trpc/react'
import { APPEND_BATCH } from '#/lib/bulk-routes/limits'
import type { TRPCRouter } from '#/integrations/trpc/router'

type Inputs = inferRouterInputs<TRPCRouter>['bulkRoutes']
export type NewList = Omit<Inputs['create'], 'organizationId' | 'rowTotal'>
export type NewRow = Inputs['appendRows']['rows'][number]

type State = {
  phase: 'idle' | 'starting' | 'saving' | 'stopped' | 'deleted' | 'done'
  saved: number
  total: number
  planId: string | null
  /** Why the import couldn't start; no `message` when the connection failed. */
  startError: { message: string | null } | null
}

const IDLE: State = {
  phase: 'idle',
  saved: 0,
  total: 0,
  planId: null,
  startError: null,
}

/** Creates a list, then saves its rows one chunk at a time. */
export function useImport(organizationId: string) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  // Offline, a mutation fails and can be retried instead of waiting.
  const create = useMutation(
    trpc.bulkRoutes.create.mutationOptions({ networkMode: 'always' }),
  )
  const append = useMutation(
    trpc.bulkRoutes.appendRows.mutationOptions({ networkMode: 'always' }),
  )
  const [state, setState] = useState(IDLE)
  // True only while rows are saving, and read when someone tries to leave.
  const saving = useRef(false)
  // Raised to end the chunk loop: on leaving, unmounting or starting again.
  const run = useRef(0)
  const job = useRef<{ planId: string; rows: Array<NewRow> } | null>(null)
  const saved = useRef(0)

  useEffect(
    () => () => {
      run.current++
      saving.current = false
    },
    [],
  )

  const refresh = () =>
    queryClient.invalidateQueries(trpc.bulkRoutes.pathFilter())

  async function save() {
    const token = ++run.current
    const { planId, rows } = job.current!
    saving.current = true
    setState((s) => ({ ...s, phase: 'saving', planId }))
    try {
      while (saved.current < rows.length) {
        const from = saved.current
        const chunk = rows.slice(from, from + APPEND_BATCH)
        await append.mutateAsync({
          organizationId,
          planId,
          firstRow: from + 1,
          rows: chunk,
        })
        // A reply after leaving counts for nothing on this page.
        if (token !== run.current) return void refresh()
        saved.current = from + chunk.length
        setState((s) => ({ ...s, saved: saved.current }))
      }
    } catch (error) {
      void refresh()
      if (token !== run.current) return
      saving.current = false
      const gone =
        error instanceof TRPCClientError && error.data?.code === 'NOT_FOUND'
      setState((s) => ({ ...s, phase: gone ? 'deleted' : 'stopped' }))
      return
    }
    saving.current = false
    void refresh()
    setState((s) => ({ ...s, phase: 'done' }))
  }

  async function start(list: NewList, rows: Array<NewRow>) {
    const token = ++run.current
    setState({ ...IDLE, phase: 'starting', total: rows.length })
    let planId: string
    try {
      const created = await create.mutateAsync({
        ...list,
        organizationId,
        rowTotal: rows.length,
      })
      planId = created.id
    } catch (error) {
      if (token !== run.current) return
      const message =
        error instanceof TRPCClientError && error.data ? error.message : null
      setState({ ...IDLE, startError: { message } })
      return
    }
    void refresh()
    if (token !== run.current) return
    job.current = { planId, rows }
    saved.current = 0
    await save()
  }

  return {
    ...state,
    isSaving: () => saving.current,
    start,
    retry: save,
    /** Sends no more chunks. The list stays incomplete. */
    stop: () => {
      run.current++
      saving.current = false
    },
    showStopped: () => setState((s) => ({ ...s, phase: 'stopped' })),
  }
}
