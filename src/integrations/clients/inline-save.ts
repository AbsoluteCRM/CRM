/**
 * Runs a save and calls `onSaved` only when it succeeded. A rejection is
 * swallowed (the mutation's onError already showed the warning); returns
 * whether it saved.
 */
export async function saveThenNotify(
  save: () => Promise<unknown>,
  onSaved: () => void,
) {
  try {
    await save()
  } catch {
    return false
  }
  onSaved()
  return true
}

/**
 * Saves an edited field; a save that rejects or resolves `false` (see
 * `saveThenNotify`) puts the server value back.
 */
export async function saveInlineEdit(
  field: { value: string },
  serverValue: string,
  onSave: (value: string) => void | Promise<unknown>,
) {
  if (field.value === serverValue) return
  try {
    if ((await onSave(field.value)) === false) field.value = serverValue
  } catch {
    field.value = serverValue
  }
}
