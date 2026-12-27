export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      ai_summaries: {
        Row: {
          created_at: string
          fingerprint: string
          id: string
          summary: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          fingerprint: string
          id: string
          summary: NonNullable<Json>
        }
        Update: {
          created_at?: string
          fingerprint?: string
          id?: string
          summary?: NonNullable<Json>
        }
        Relationships: []
      }
      analysis_snapshot_cache: {
        Row: {
          id: string
          payload: string
          refreshed_at: string
          revision: string
        }
        ComputedFields: never
        Insert: {
          id: string
          payload: string
          refreshed_at?: string
          revision: string
        }
        Update: {
          id?: string
          payload?: string
          refreshed_at?: string
          revision?: string
        }
        Relationships: []
      }
      auto_score_daily: {
        Row: {
          day: string
          scored_count: number
          stop_reason: string | null
          stopped_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          day: string
          scored_count?: number
          stop_reason?: string | null
          stopped_at?: string | null
          updated_at?: string
        }
        Update: {
          day?: string
          scored_count?: number
          stop_reason?: string | null
          stopped_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      brand_logos: {
        Row: {
          domain: string
          fetched_at: string
          logo: string | null
        }
        ComputedFields: never
        Insert: {
          domain: string
          fetched_at?: string
          logo?: string | null
        }
        Update: {
          domain?: string
          fetched_at?: string
          logo?: string | null
        }
        Relationships: []
      }
      feed_items: {
        Row: {
          company_name: string
          created_at: string
          cve_id: string | null
          domain: string | null
          headline: string
          id: string
          product: string | null
          published_on: string
          source: string
          source_url: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_name: string
          created_at?: string
          cve_id?: string | null
          domain?: string | null
          headline: string
          id?: string
          product?: string | null
          published_on: string
          source: string
          source_url: string
          updated_at?: string
        }
        Update: {
          company_name?: string
          created_at?: string
          cve_id?: string | null
          domain?: string | null
          headline?: string
          id?: string
          product?: string | null
          published_on?: string
          source?: string
          source_url?: string
          updated_at?: string
        }
        Relationships: []
      }
      feed_state: {
        Row: {
          id: string
          last_company_count: number | null
          last_error: string | null
          last_ingest_at: string | null
          last_item_count: number | null
          last_skipped_count: number | null
          last_success_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          last_company_count?: number | null
          last_error?: string | null
          last_ingest_at?: string | null
          last_item_count?: number | null
          last_skipped_count?: number | null
          last_success_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          last_company_count?: number | null
          last_error?: string | null
          last_ingest_at?: string | null
          last_item_count?: number | null
          last_skipped_count?: number | null
          last_success_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      feedback: {
        Row: {
          bot_note: string | null
          created_at: string
          email: string | null
          id: string
          ip: string | null
          message: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bot_note?: string | null
          created_at?: string
          email?: string | null
          id?: string
          ip?: string | null
          message: string
          status?: string
          updated_at?: string
        }
        Update: {
          bot_note?: string | null
          created_at?: string
          email?: string | null
          id?: string
          ip?: string | null
          message?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      job_leases: {
        Row: {
          lease_until: string
          name: string
          owner: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          lease_until: string
          name: string
          owner: string
          updated_at?: string
        }
        Update: {
          lease_until?: string
          name?: string
          owner?: string
          updated_at?: string
        }
        Relationships: []
      }
      lookup_aliases: {
        Row: {
          created_at: string
          domain: string
          input: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain: string
          input: string
        }
        Update: {
          created_at?: string
          domain?: string
          input?: string
        }
        Relationships: []
      }
      lookup_log: {
        Row: {
          created_at: string
          id: number
          ip: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: never
          ip: string
        }
        Update: {
          created_at?: string
          id?: never
          ip?: string
        }
        Relationships: []
      }
      lookups: {
        Row: {
          created_at: string
          domain: string
          incomplete: boolean | null
          industry: string | null
          industry_checked_at: string | null
          industry_raw: string | null
          logo: string | null
          name: string | null
          result: NonNullable<Json>
          score: number | null
          scored_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain: string
          incomplete?: boolean | null
          industry?: string | null
          industry_checked_at?: string | null
          industry_raw?: string | null
          logo?: string | null
          name?: string | null
          result: NonNullable<Json>
          score?: number | null
          scored_at?: string | null
        }
        Update: {
          created_at?: string
          domain?: string
          incomplete?: boolean | null
          industry?: string | null
          industry_checked_at?: string | null
          industry_raw?: string | null
          logo?: string | null
          name?: string | null
          result?: NonNullable<Json>
          score?: number | null
          scored_at?: string | null
        }
        Relationships: []
      }
      methodology_annotations: {
        Row: {
          description: string
          effective_at: string
          impacts: NonNullable<Json>
          key: string
          title: string
        }
        ComputedFields: never
        Insert: {
          description: string
          effective_at: string
          impacts?: NonNullable<Json>
          key: string
          title: string
        }
        Update: {
          description?: string
          effective_at?: string
          impacts?: NonNullable<Json>
          key?: string
          title?: string
        }
        Relationships: []
      }
      score_history: {
        Row: {
          agentic: number | null
          deployment: number | null
          domain: string
          incomplete: boolean
          method_version: string
          recorded_at: string
          reliability: number | null
          restated: boolean
          score: number | null
          security: number | null
          snapshot_date: string
          source: string
          vulnerabilities: number | null
          weights: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          agentic?: number | null
          deployment?: number | null
          domain: string
          incomplete?: boolean
          method_version: string
          recorded_at?: string
          reliability?: number | null
          restated?: boolean
          score?: number | null
          security?: number | null
          snapshot_date: string
          source: string
          vulnerabilities?: number | null
          weights: NonNullable<Json>
        }
        Update: {
          agentic?: number | null
          deployment?: number | null
          domain?: string
          incomplete?: boolean
          method_version?: string
          recorded_at?: string
          reliability?: number | null
          restated?: boolean
          score?: number | null
          security?: number | null
          snapshot_date?: string
          source?: string
          vulnerabilities?: number | null
          weights?: NonNullable<Json>
        }
        Relationships: []
      }
      score_queue: {
        Row: {
          attempts: number
          company_name: string
          created_at: string
          domain: string
          last_error: string | null
          priority: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          company_name: string
          created_at?: string
          domain: string
          last_error?: string | null
          priority?: number
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          company_name?: string
          created_at?: string
          domain?: string
          last_error?: string | null
          priority?: number
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      subprocessor_lists: {
        Row: {
          attempts: number
          credits: number
          domain: string
          error: string | null
          fetched_at: string
          method: string | null
          source_url: string | null
          status: string
          vendor_count: number
          vendors: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          credits?: number
          domain: string
          error?: string | null
          fetched_at?: string
          method?: string | null
          source_url?: string | null
          status: string
          vendor_count?: number
          vendors?: NonNullable<Json>
        }
        Update: {
          attempts?: number
          credits?: number
          domain?: string
          error?: string | null
          fetched_at?: string
          method?: string | null
          source_url?: string | null
          status?: string
          vendor_count?: number
          vendors?: NonNullable<Json>
        }
        Relationships: []
      }
      worker_read_cache: {
        Row: {
          bucket: string
          build: string
          checksum: string
          payload: string
          refreshed_at: string
          revision: string
          slot: number
        }
        ComputedFields: never
        Insert: {
          bucket: string
          build: string
          checksum: string
          payload: string
          refreshed_at?: string
          revision: string
          slot: number
        }
        Update: {
          bucket?: string
          build?: string
          checksum?: string
          payload?: string
          refreshed_at?: string
          revision?: string
          slot?: number
        }
        Relationships: []
      }
    }
    Views: {
      verified_worker_read_cache: {
        Row: {
          bucket: string | null
          build: string | null
          checksum: string | null
          payload: string | null
          refreshed_at: string | null
          revision: string | null
          slot: number | null
        }
        ComputedFields: never
        Insert: {
          bucket?: string | null
          build?: string | null
          checksum?: string | null
          payload?: string | null
          refreshed_at?: string | null
          revision?: string | null
          slot?: number | null
        }
        Update: {
          bucket?: string | null
          build?: string | null
          checksum?: string | null
          payload?: string | null
          refreshed_at?: string | null
          revision?: string | null
          slot?: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      acquire_job_lease: {
        Args: { p_name: string; p_owner: string; p_seconds: number }
        Returns: boolean
      }
      claim_auto_score_slot: {
        Args: { p_cap: number; p_day: string }
        Returns: boolean
      }
      release_job_lease: {
        Args: { p_name: string; p_owner: string }
        Returns: undefined
      }
      set_lookup_industry: {
        Args: {
          p_checked_at?: string
          p_checked_only?: boolean
          p_domain: string
          p_industry?: string
          p_raw?: string
        }
        Returns: boolean
      }
      worker_cache_revision: { Args: { p_bucket: string }; Returns: string }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
