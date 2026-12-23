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
      daily_commission_trackers: {
        Row: {
          cap_reached: boolean | null
          commission_paid_ngn: number
          daily_cap_ngn: number
          id: string
          rider_id: string
          tracking_date: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cap_reached?: never
          commission_paid_ngn?: number
          daily_cap_ngn?: number
          id?: string
          rider_id: string
          tracking_date?: string
          updated_at?: string
        }
        Update: {
          cap_reached?: never
          commission_paid_ngn?: number
          daily_cap_ngn?: number
          id?: string
          rider_id?: string
          tracking_date?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_commission_trackers_rider_id_fkey"
            columns: ["rider_id"]
            isOneToOne: false
            referencedRelation: "rider_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deliveries: {
        Row: {
          agreed_delivery_fee: number | null
          assigned_at: string | null
          cancellation_reason: string | null
          cancelled_by: string | null
          city_code: string
          created_at: string
          delivered_at: string | null
          delivery_mode: string
          distance_km: number
          dropoff_address: string
          dropoff_location: unknown
          dropoff_photo_url: string | null
          dropoff_pin: string
          fairband_ceiling: number
          fairband_floor: number
          fairband_recommended: number
          id: string
          is_pod: boolean
          live_tracking_token: string
          package_category: string
          package_description: string | null
          payment_method: string
          picked_up_at: string | null
          pickup_address: string
          pickup_location: unknown
          pickup_photo_url: string | null
          pickup_pin: string
          pod_dva_account: string | null
          pod_item_amount: number
          pod_settled: boolean
          recipient_name: string
          recipient_phone: string
          rider_id: string | null
          sender_id: string
          sender_offer_fee: number
          status: string
          tracking_code: string
          updated_at: string
          vehicle_class_requested: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          agreed_delivery_fee?: number | null
          assigned_at?: string | null
          cancellation_reason?: string | null
          cancelled_by?: string | null
          city_code?: string
          created_at?: string
          delivered_at?: string | null
          delivery_mode?: string
          distance_km: number
          dropoff_address: string
          dropoff_location: unknown
          dropoff_photo_url?: string | null
          dropoff_pin: string
          fairband_ceiling: number
          fairband_floor: number
          fairband_recommended: number
          id?: string
          is_pod?: boolean
          live_tracking_token: string
          package_category?: string
          package_description?: string | null
          payment_method?: string
          picked_up_at?: string | null
          pickup_address: string
          pickup_location: unknown
          pickup_photo_url?: string | null
          pickup_pin: string
          pod_dva_account?: string | null
          pod_item_amount?: number
          pod_settled?: boolean
          recipient_name: string
          recipient_phone: string
          rider_id?: string | null
          sender_id: string
          sender_offer_fee: number
          status?: string
          tracking_code: string
          updated_at?: string
          vehicle_class_requested?: string
          vehicle_id?: string | null
        }
        Update: {
          agreed_delivery_fee?: number | null
          assigned_at?: string | null
          cancellation_reason?: string | null
          cancelled_by?: string | null
          city_code?: string
          created_at?: string
          delivered_at?: string | null
          delivery_mode?: string
          distance_km?: number
          dropoff_address?: string
          dropoff_location?: unknown
          dropoff_photo_url?: string | null
          dropoff_pin?: string
          fairband_ceiling?: number
          fairband_floor?: number
          fairband_recommended?: number
          id?: string
          is_pod?: boolean
          live_tracking_token?: string
          package_category?: string
          package_description?: string | null
          payment_method?: string
          picked_up_at?: string | null
          pickup_address?: string
          pickup_location?: unknown
          pickup_photo_url?: string | null
          pickup_pin?: string
          pod_dva_account?: string | null
          pod_item_amount?: number
          pod_settled?: boolean
          recipient_name?: string
          recipient_phone?: string
          rider_id?: string | null
          sender_id?: string
          sender_offer_fee?: number
          status?: string
          tracking_code?: string
          updated_at?: string
          vehicle_class_requested?: string
          vehicle_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deliveries_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_rider_id_fkey"
            columns: ["rider_id"]
            isOneToOne: false
            referencedRelation: "rider_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_vehicle_id_fkey"
            columns: ["vehicle_id"]
            isOneToOne: false
            referencedRelation: "fleet_vehicles"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_bids: {
        Row: {
          created_at: string
          delivery_id: string
          eta_minutes: number
          expires_at: string
          id: string
          offered_fee: number
          rider_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_id: string
          eta_minutes: number
          expires_at: string
          id?: string
          offered_fee: number
          rider_id: string
          status?: string
        }
        Update: {
          created_at?: string
          delivery_id?: string
          eta_minutes?: number
          expires_at?: string
          id?: string
          offered_fee?: number
          rider_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_bids_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_bids_rider_id_fkey"
            columns: ["rider_id"]
            isOneToOne: false
            referencedRelation: "rider_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fleet_vehicles: {
        Row: {
          box_capacity_liters: number
          created_at: string
          fleet_owner_id: string | null
          fuel_type: string
          id: string
          insurance_expiry: string
          is_active: boolean
          is_box_inspected: boolean
          make_model: string
          plate_number: string
          rider_id: string | null
          roadworthiness_expiry: string
          updated_at: string
          vehicle_class: string
        }
        ComputedFields: never
        Insert: {
          box_capacity_liters?: number
          created_at?: string
          fleet_owner_id?: string | null
          fuel_type?: string
          id?: string
          insurance_expiry: string
          is_active?: boolean
          is_box_inspected?: boolean
          make_model: string
          plate_number: string
          rider_id?: string | null
          roadworthiness_expiry: string
          updated_at?: string
          vehicle_class: string
        }
        Update: {
          box_capacity_liters?: number
          created_at?: string
          fleet_owner_id?: string | null
          fuel_type?: string
          id?: string
          insurance_expiry?: string
          is_active?: boolean
          is_box_inspected?: boolean
          make_model?: string
          plate_number?: string
          rider_id?: string | null
          roadworthiness_expiry?: string
          updated_at?: string
          vehicle_class?: string
        }
        Relationships: [
          {
            foreignKeyName: "fleet_vehicles_fleet_owner_id_fkey"
            columns: ["fleet_owner_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fleet_vehicles_rider_id_fkey"
            columns: ["rider_id"]
            isOneToOne: false
            referencedRelation: "rider_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      fuel_index_configs: {
        Row: {
          base_wear_tear_per_km: number
          city_code: string
          fuel_type: string
          id: string
          is_active: boolean
          price_per_unit: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          base_wear_tear_per_km: number
          city_code: string
          fuel_type: string
          id?: string
          is_active?: boolean
          price_per_unit: number
          updated_at?: string
        }
        Update: {
          base_wear_tear_per_km?: number
          city_code?: string
          fuel_type?: string
          id?: string
          is_active?: boolean
          price_per_unit?: number
          updated_at?: string
        }
        Relationships: []
      }
      ledger_transactions: {
        Row: {
          amount: number
          balance_after: number
          balance_before: number
          created_at: string
          delivery_id: string | null
          direction: string
          id: string
          metadata: NonNullable<Json>
          reference: string
          tx_type: string
          wallet_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          balance_after: number
          balance_before: number
          created_at?: string
          delivery_id?: string | null
          direction: string
          id?: string
          metadata?: NonNullable<Json>
          reference: string
          tx_type: string
          wallet_id: string
        }
        Update: {
          amount?: number
          balance_after?: number
          balance_before?: number
          created_at?: string
          delivery_id?: string | null
          direction?: string
          id?: string
          metadata?: NonNullable<Json>
          reference?: string
          tx_type?: string
          wallet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ledger_transactions_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_transactions_wallet_id_fkey"
            columns: ["wallet_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      rider_profiles: {
        Row: {
          created_at: string
          dva_account_number: string | null
          dva_bank_name: string | null
          goods_in_transit_verified: boolean
          guarantor_1_name: string | null
          guarantor_1_phone: string | null
          guarantor_2_name: string | null
          guarantor_2_phone: string | null
          id: string
          is_online: boolean
          is_pro: boolean
          kyc_status: string
          lasdri_card_number: string | null
          lassra_id: string | null
          license_number: string | null
          lifetime_deliveries: number
          nin_hash: string
          on_time_rate: number
          payout_account_name: string | null
          payout_account_number: string | null
          payout_bank_code: string | null
          rating: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dva_account_number?: string | null
          dva_bank_name?: string | null
          goods_in_transit_verified?: boolean
          guarantor_1_name?: string | null
          guarantor_1_phone?: string | null
          guarantor_2_name?: string | null
          guarantor_2_phone?: string | null
          id?: string
          is_online?: boolean
          is_pro?: boolean
          kyc_status?: string
          lasdri_card_number?: string | null
          lassra_id?: string | null
          license_number: string | null
          lifetime_deliveries?: number
          nin_hash: string
          on_time_rate?: number
          payout_account_name?: string | null
          payout_account_number?: string | null
          payout_bank_code?: string | null
          rating?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          dva_account_number?: string | null
          dva_bank_name?: string | null
          goods_in_transit_verified?: boolean
          guarantor_1_name?: string | null
          guarantor_1_phone?: string | null
          guarantor_2_name?: string | null
          guarantor_2_phone?: string | null
          id?: string
          is_online?: boolean
          is_pro?: boolean
          kyc_status?: string
          lasdri_card_number?: string | null
          lassra_id?: string | null
          license_number?: string | null
          lifetime_deliveries?: number
          nin_hash?: string
          on_time_rate?: number
          payout_account_name?: string | null
          payout_account_number?: string | null
          payout_bank_code?: string | null
          rating?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rider_profiles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          bvn_verified: boolean
          cac_number: string | null
          created_at: string
          email: string | null
          expo_push_token: string | null
          first_name: string
          full_name: string
          id: string
          is_active: boolean
          kyc_tier: number
          last_name: string
          nin_hash: string | null
          phone_number: string
          profile_photo_url: string | null
          role: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bvn_verified?: boolean
          cac_number?: string | null
          created_at?: string
          email?: string | null
          expo_push_token?: string | null
          first_name: string
          full_name: string
          id: string
          is_active?: boolean
          kyc_tier?: number
          last_name: string
          nin_hash?: string | null
          phone_number: string
          profile_photo_url?: string | null
          role?: string
          updated_at?: string
        }
        Update: {
          bvn_verified?: boolean
          cac_number?: string | null
          created_at?: string
          email?: string | null
          expo_push_token?: string | null
          first_name?: string
          full_name?: string
          id?: string
          is_active?: boolean
          kyc_tier?: number
          last_name?: string
          nin_hash?: string | null
          phone_number?: string
          profile_photo_url?: string | null
          role?: string
          updated_at?: string
        }
        Relationships: []
      }
      wallets: {
        Row: {
          available_balance: number
          created_at: string
          currency: string
          escrow_balance: number
          id: string
          is_frozen: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          available_balance?: number
          created_at?: string
          currency?: string
          escrow_balance?: number
          id?: string
          is_frozen?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          available_balance?: number
          created_at?: string
          currency?: string
          escrow_balance?: number
          id?: string
          is_frozen?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wallets_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      find_open_deliveries_near_rider: {
        Args: {
          p_lat: number
          p_lng: number
          p_radius_meters?: number
          p_vehicle_class?: string
        }
        Returns: {
          delivery_id: string
          delivery_mode: string
          distance_km: number
          dropoff_address: string
          fairband_ceiling: number
          fairband_floor: number
          is_pod: boolean
          package_category: string
          pickup_address: string
          pickup_distance_meters: number
          sender_offer_fee: number
          tracking_code: string
        }[]
      }
      find_smart_batch_matches: {
        Args: { p_active_delivery_id: string; p_max_detour_meters?: number }
        Returns: {
          candidate_delivery_id: string
          dropoff_address: string
          dropoff_gap_meters: number
          pickup_address: string
          pickup_gap_meters: number
          sender_offer_fee: number
          tracking_code: string
        }[]
      }
      is_approved_online_rider: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_approved_rider: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_my_rider_profile: {
        Args: { target_rider_id: string }
        Returns: boolean
      }
      settle_delivery_earnings: {
        Args: { p_delivery_id: string; p_idempotency_ref: string }
        Returns: Json
      }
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
