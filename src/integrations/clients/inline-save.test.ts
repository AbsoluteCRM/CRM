import { describe, expect, it, vi } from 'vitest'

import { saveInlineEdit, saveThenNotify } from './inline-save'

describe('saveThenNotify', () => {
  it('announces only after the save resolved', async () => {
    const onSaved = vi.fn()
    let finish!: () => void
    const pending = saveThenNotify(
      () => new Promise<void>((r) => (finish = r)),
      onSaved,
    )
    expect(onSaved).not.toHaveBeenCalled()
    finish()
    await expect(pending).resolves.toBe(true)
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('shows no success message when the save fails', async () => {
    const onSaved = vi.fn()
    await expect(
      saveThenNotify(() => Promise.reject(new Error('nope')), onSaved),
    ).resolves.toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })
})

describe('saveInlineEdit', () => {
  it('skips an unchanged value', async () => {
    const onSave = vi.fn()
    await saveInlineEdit({ value: 'a' }, 'a', onSave)
    expect(onSave).not.toHaveBeenCalled()
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('nope'))],
    ['resolves false', () => Promise.resolve(false)],
  ])(
    'reverts the input to the server value when the save %s',
    async (_n, save) => {
      const field = { value: 'typed' }
      await saveInlineEdit(field, 'server', save)
      expect(field.value).toBe('server')
    },
  )

  it('keeps the typed value after a successful save', async () => {
    const field = { value: 'typed' }
    await saveInlineEdit(field, 'server', () => Promise.resolve(true))
    expect(field.value).toBe('typed')
  })
})
