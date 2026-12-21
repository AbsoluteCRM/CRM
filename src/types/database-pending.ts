import type { Json } from './database'

// Types for supabase/migrations/20261222000000_quote_approval_guard.sql, written
// in the generator's style until `pnpm db:types` can run against a database
// that has the migration. After regenerating, delete this file and its use in
// database-client.ts; tsc then shows any difference.

export type QuoteApprovalChannel =
  'customer_link' | 'customer_account' | 'staff_phone'

export type PendingQuoteColumns = {
  approval_note: string | null
  approval_same_network: boolean | null
  approval_staff_session: boolean | null
  approval_user_agent: string | null
  approved_via: QuoteApprovalChannel | null
}

export type PendingQuoteShareTokenColumns = {
  issued_by: string | null
  issued_ip_hash: string | null
  recipient_email: string | null
}

type QuoteMessageRow = {
  body: string
  created_at: string
  id: string
  sender_kind: string
}

type IssuedLink = {
  recipient_email: string
  token: string
  token_id: string
}

export type PendingFunctions = {
  portal_token_accept_quote: {
    Args: {
      p_ip_hash?: string
      p_selected_optional_line_ids: string[]
      p_session_user_id: string
      p_token_hash: string
      p_user_agent?: string
    }
    Returns: undefined
  }
  portal_token_decline_quote: {
    Args: { p_reason: string; p_session_user_id: string; p_token_hash: string }
    Returns: undefined
  }
  portal_token_post_customer_message: {
    Args: {
      p_body: string
      p_client_message_id: string
      p_session_user_id: string
      p_token_hash: string
    }
    Returns: QuoteMessageRow[]
  }
  portal_token_view_quote: {
    Args: { p_token_hash: string; p_viewer_user_id: string }
    Returns: Json
  }
  record_phone_approval: {
    Args: { p_note: string; p_organization_id: string; p_quote_id: string }
    Returns: string
  }
  rotate_quote_token_as: {
    Args: {
      p_actor_user_id: string
      p_issued_ip_hash?: string
      p_organization_id: string
      p_quote_id: string
    }
    Returns: IssuedLink[]
  }
  send_quote_as: {
    Args: {
      p_actor_user_id: string
      p_issued_ip_hash?: string
      p_organization_id: string
      p_quote_id: string
    }
    Returns: IssuedLink[]
  }
}
