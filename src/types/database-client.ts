import type { Database as GeneratedDatabase } from './database'

type Functions = GeneratedDatabase['public']['Functions']

// The generator types RPC arguments as non-null, but these SQL arguments
// accept null (to clear a value or leave it unset). List them here instead of
// casting at the call site.
type NullableArgs = {
  move_crew_member: 'p_crew_id'
  set_crew_lead: 'p_member_id'
  request_time_off: 'p_note'
  record_time_off: 'p_note'
  review_time_off: 'p_note'
  submit_request_cart: 'p_phone' | 'p_notes'
  record_quote_delivery: 'p_message_id' | 'p_error'
}

// Mapping over Pick keeps an argument optional when it has a SQL default.
type WithNullable<
  TFn extends keyof NullableArgs,
  TArgs = Functions[TFn]['Args'],
  TWidened = Pick<TArgs, NullableArgs[TFn] & keyof TArgs>,
> = Omit<Functions[TFn], 'Args'> & {
  Args: Omit<TArgs, NullableArgs[TFn]> & {
    [K in keyof TWidened]: TWidened[K] | null
  }
}

export type Database = Omit<GeneratedDatabase, 'public'> & {
  public: Omit<GeneratedDatabase['public'], 'Functions'> & {
    Functions: Omit<Functions, keyof NullableArgs> & {
      [TFn in keyof NullableArgs]: WithNullable<TFn>
    }
  }
}
