import type { Database as GeneratedDatabase } from './database'
import type {
  PendingFunctions,
  PendingQuoteColumns,
  PendingQuoteShareTokenColumns,
  QuoteApprovalChannel,
} from './database-pending'

type GeneratedPublic = GeneratedDatabase['public']
type GeneratedTables = GeneratedPublic['Tables']

// Adds columns from database-pending.ts to a generated table. Removed with
// that file once the types are regenerated.
type WithColumns<
  TTable extends { Row: object; Insert: object; Update: object },
  TColumns,
> = Omit<TTable, 'Row' | 'Insert' | 'Update'> & {
  Row: TTable['Row'] & TColumns
  Insert: TTable['Insert'] & Partial<TColumns>
  Update: TTable['Update'] & Partial<TColumns>
}

type Tables = Omit<GeneratedTables, 'quotes' | 'quote_share_tokens'> & {
  quotes: WithColumns<GeneratedTables['quotes'], PendingQuoteColumns>
  quote_share_tokens: WithColumns<
    GeneratedTables['quote_share_tokens'],
    PendingQuoteShareTokenColumns
  >
}

type Functions = GeneratedPublic['Functions'] & PendingFunctions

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
  send_quote_as: 'p_issued_ip_hash'
  rotate_quote_token_as: 'p_issued_ip_hash'
  portal_token_view_quote: 'p_viewer_user_id'
  portal_token_accept_quote: 'p_session_user_id' | 'p_ip_hash' | 'p_user_agent'
  portal_token_decline_quote: 'p_session_user_id' | 'p_reason'
  portal_token_post_customer_message: 'p_session_user_id'
  save_route_definition: 'p_id' | 'p_revision' | 'p_crew'
  set_saved_route_override: 'p_date'
  preview_saved_route: 'p_occurrence' | 'p_crew'
  deploy_saved_route: 'p_occurrence'
  edit_published_run: 'p_date'
  schedule_backlog_job: 'p_visit' | 'p_occurrence' | 'p_crew'
  create_route_service_job:
    | 'p_start'
    | 'p_end'
    | 'p_instructions'
    | 'p_window_start'
    | 'p_window_minutes'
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
  public: Omit<GeneratedPublic, 'Tables' | 'Functions' | 'Enums'> & {
    Tables: Tables
    Enums: GeneratedPublic['Enums'] & {
      quote_approval_channel: QuoteApprovalChannel
    }
    Functions: Omit<Functions, keyof NullableArgs> & {
      [TFn in keyof NullableArgs]: WithNullable<TFn>
    }
  }
}
