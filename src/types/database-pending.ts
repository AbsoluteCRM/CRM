// Types for supabase/migrations/20261221190000_request_alerts.sql, as the
// generator writes them for that migration, until `pnpm db:types` can run
// against a database that has it. After regenerating, delete this file and its
// use in database-client.ts; tsc then shows any difference.

export type PendingTables = {
  request_alert_attempts: {
    Row: {
      attempted_at: string
      failed: boolean
      id: string
      user_id: string
    }
    Insert: {
      attempted_at?: string
      failed?: boolean
      id?: string
      user_id: string
    }
    Update: {
      attempted_at?: string
      failed?: boolean
      id?: string
      user_id?: string
    }
    Relationships: []
  }
  request_alert_opt_ins: {
    Row: {
      alerted_through: string
      created_at: string
      last_attempt_at: string | null
      member_id: string
      organization_id: string
      user_id: string
    }
    Insert: {
      alerted_through?: string
      created_at?: string
      last_attempt_at?: string | null
      member_id: string
      organization_id: string
      user_id: string
    }
    Update: {
      alerted_through?: string
      created_at?: string
      last_attempt_at?: string | null
      member_id?: string
      organization_id?: string
      user_id?: string
    }
    Relationships: [
      {
        foreignKeyName: 'request_alert_opt_ins_organization_id_member_id_fkey'
        columns: ['organization_id', 'member_id']
        isOneToOne: false
        referencedRelation: 'organization_members'
        referencedColumns: ['organization_id', 'id']
      },
    ]
  }
}

export type PendingFunctions = {
  claim_request_alert: {
    Args: Record<PropertyKey, never>
    Returns: {
      alerted_through: string
      attempt_id: string
      company_name: string
      email: string
      member_id: string
      organization_id: string
      request_count: number
      request_id: string
      service_names: string[]
      submitted_at: string
      time_zone: string
      user_id: string
    }[]
  }
}
