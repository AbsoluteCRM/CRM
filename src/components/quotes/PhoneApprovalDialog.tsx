import { useState } from 'react'
import { Btn, Field, Modal, TextArea } from '#/components/crm/ui'

export const PHONE_NOTE_MAX = 500

/** Staff record that the customer approved a sent quote by phone. */
export default function PhoneApprovalDialog({
  open,
  onOpenChange,
  number,
  total,
  pending = false,
  error,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  number: string
  /** The formatted total, e.g. "$262.50". */
  total: string
  pending?: boolean
  error?: string | null
  /** Resolves true when recorded; the dialog keeps the note otherwise. */
  onConfirm: (note: string) => Promise<boolean>
}) {
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const trimmed = note.trim()
  const valid = trimmed.length >= 1 && trimmed.length <= PHONE_NOTE_MAX
  const busy = pending || submitting

  async function confirm() {
    setSubmitting(true)
    try {
      if (await onConfirm(trimmed)) {
        setNote('')
        onOpenChange(false)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onOpenChange(false)
      }}
      title="Record a phone approval?"
    >
      <form
        className="space-y-4 text-sm"
        onSubmit={(event) => {
          event.preventDefault()
          if (valid && !busy) void confirm()
        }}
      >
        <p>
          Use this only when the customer approved quote {number} ({total}) by
          phone or in person. It's saved as recorded by you, labeled
          "Staff-recorded" here and on the customer's link, and it can't be
          undone.
        </p>
        <Field
          label="Who approved, and when"
          htmlFor="phone-approval-note"
          hint={`${trimmed.length}/${PHONE_NOTE_MAX}`}
        >
          <TextArea
            id="phone-approval-note"
            value={note}
            maxLength={PHONE_NOTE_MAX}
            required
            placeholder="Jane Doe, call on Dec 11 at 2 pm"
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        {error && <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Btn
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Btn>
          <Btn type="submit" disabled={busy || !valid}>
            {busy ? 'Recording…' : 'Record approval'}
          </Btn>
        </div>
      </form>
    </Modal>
  )
}
