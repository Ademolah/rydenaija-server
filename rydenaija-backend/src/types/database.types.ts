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
      account_deletion_logs: {
        Row: {
          created_at: string
          id: string
          reason: string | null
          retained_notice_version: string
          role: string
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          reason?: string | null
          retained_notice_version?: string
          role: string
          source?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          reason?: string | null
          retained_notice_version?: string
          role?: string
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_deletion_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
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
          chat_closed_at: string | null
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
          paid_amount_kobo: number
          payment_confirmed_at: string | null
          payment_method: string
          payment_status: string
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
          chat_closed_at?: string | null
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
          paid_amount_kobo?: number
          payment_confirmed_at?: string | null
          payment_method?: string
          payment_status?: string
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
          chat_closed_at?: string | null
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
          paid_amount_kobo?: number
          payment_confirmed_at?: string | null
          payment_method?: string
          payment_status?: string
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
      delivery_messages: {
        Row: {
          id: string
          delivery_id: string
          sender_id: string | null
          sender_role: string
          message_type: string
          body: string
          client_message_id: string | null
          event_key: string | null
          read_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          delivery_id: string
          sender_id?: string | null
          sender_role: string
          message_type?: string
          body: string
          client_message_id?: string | null
          event_key?: string | null
          read_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          delivery_id?: string
          sender_id?: string | null
          sender_role?: string
          message_type?: string
          body?: string
          client_message_id?: string | null
          event_key?: string | null
          read_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_messages_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "users"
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
      delivery_ratings: {
        Row: {
          comment: string | null
          created_at: string
          delivery_id: string
          id: string
          rider_id: string
          sender_id: string
          stars: number
        }
        Insert: {
          comment?: string | null
          created_at?: string
          delivery_id: string
          id?: string
          rider_id: string
          sender_id: string
          stars: number
        }
        Update: {
          comment?: string | null
          created_at?: string
          delivery_id?: string
          id?: string
          rider_id?: string
          sender_id?: string
          stars?: number
        }
        Relationships: []
      }
      fleet_vehicles: {
        Row: {
          bike_type: string | null
          box_capacity_liters: number
          created_at: string
          fleet_owner_id: string | null
          fleet_tag: string | null
          fuel_type: string
          id: string
          insurance_expiry: string | null
          is_active: boolean
          is_box_inspected: boolean
          make_model: string
          plate_number: string | null
          rider_id: string | null
          roadworthiness_expiry: string | null
          updated_at: string
          vehicle_class: string
        }
        ComputedFields: never
        Insert: {
          bike_type?: string | null
          box_capacity_liters?: number
          created_at?: string
          fleet_owner_id?: string | null
          fleet_tag?: string | null
          fuel_type?: string
          id?: string
          insurance_expiry?: string | null
          is_active?: boolean
          is_box_inspected?: boolean
          make_model: string
          plate_number?: string | null
          rider_id?: string | null
          roadworthiness_expiry?: string | null
          updated_at?: string
          vehicle_class: string
        }
        Update: {
          bike_type?: string | null
          box_capacity_liters?: number
          created_at?: string
          fleet_owner_id?: string | null
          fleet_tag?: string | null
          fuel_type?: string
          id?: string
          insurance_expiry?: string | null
          is_active?: boolean
          is_box_inspected?: boolean
          make_model?: string
          plate_number?: string | null
          rider_id?: string | null
          roadworthiness_expiry?: string | null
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
      payment_refunds: {
        Row: {
          amount_kobo: number
          created_at: string
          currency: string
          customer_bank_account_number: string | null
          customer_bank_code: string | null
          delivery_id: string | null
          failure_reason: string | null
          id: string
          initiated_by: string | null
          payment_transaction_id: string
          paystack_refund_id: number | null
          reason: string
          reference: string
          refund_type: string
          resolved_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_kobo: number
          created_at?: string
          currency?: string
          customer_bank_account_number?: string | null
          customer_bank_code?: string | null
          delivery_id?: string | null
          failure_reason?: string | null
          id?: string
          initiated_by?: string | null
          payment_transaction_id: string
          paystack_refund_id?: number | null
          reason: string
          reference: string
          refund_type: string
          resolved_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount_kobo?: number
          created_at?: string
          currency?: string
          customer_bank_account_number?: string | null
          customer_bank_code?: string | null
          delivery_id?: string | null
          failure_reason?: string | null
          id?: string
          initiated_by?: string | null
          payment_transaction_id?: string
          paystack_refund_id?: number | null
          reason?: string
          reference?: string
          refund_type?: string
          resolved_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_refunds_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refunds_initiated_by_fkey"
            columns: ["initiated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_refunds_payment_transaction_id_fkey"
            columns: ["payment_transaction_id"]
            isOneToOne: false
            referencedRelation: "payment_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_transactions: {
        Row: {
          authorization_url: string | null
          channel: string | null
          created_at: string
          currency: string
          delivery_fee_kobo: number
          delivery_id: string | null
          expected_amount_kobo: number
          gateway_fee_kobo: number
          id: string
          initiated_by_user_id: string | null
          item_amount_kobo: number
          metadata: NonNullable<Json>
          paid_amount_kobo: number | null
          paid_at: string | null
          payer_email: string | null
          payer_user_id: string | null
          paystack_access_code: string | null
          paystack_transaction_id: number | null
          purpose: string
          reference: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          authorization_url?: string | null
          channel?: string | null
          created_at?: string
          currency?: string
          delivery_fee_kobo?: number
          delivery_id?: string | null
          expected_amount_kobo: number
          gateway_fee_kobo?: number
          id?: string
          initiated_by_user_id?: string | null
          item_amount_kobo?: number
          metadata?: NonNullable<Json>
          paid_amount_kobo?: number | null
          paid_at?: string | null
          payer_email?: string | null
          payer_user_id?: string | null
          paystack_access_code?: string | null
          paystack_transaction_id?: number | null
          purpose: string
          reference: string
          status?: string
          updated_at?: string
        }
        Update: {
          authorization_url?: string | null
          channel?: string | null
          created_at?: string
          currency?: string
          delivery_fee_kobo?: number
          delivery_id?: string | null
          expected_amount_kobo?: number
          gateway_fee_kobo?: number
          id?: string
          initiated_by_user_id?: string | null
          item_amount_kobo?: number
          metadata?: NonNullable<Json>
          paid_amount_kobo?: number | null
          paid_at?: string | null
          payer_email?: string | null
          payer_user_id?: string | null
          paystack_access_code?: string | null
          paystack_transaction_id?: number | null
          purpose?: string
          reference?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_transactions_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_initiated_by_user_id_fkey"
            columns: ["initiated_by_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_transactions_payer_user_id_fkey"
            columns: ["payer_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      payout_requests: {
        Row: {
          account_name: string
          account_number: string
          amount_kobo: number
          bank_code: string
          bank_name: string | null
          created_at: string
          debit_ledger_tx_id: string | null
          failure_reason: string | null
          id: string
          paystack_recipient_code: string
          paystack_transfer_code: string | null
          processed_at: string | null
          reference: string
          reversal_ledger_tx_id: string | null
          status: string
          transfer_fee_kobo: number
          updated_at: string
          user_id: string
          wallet_id: string
        }
        ComputedFields: never
        Insert: {
          account_name: string
          account_number: string
          amount_kobo: number
          bank_code: string
          bank_name?: string | null
          created_at?: string
          debit_ledger_tx_id?: string | null
          failure_reason?: string | null
          id?: string
          paystack_recipient_code: string
          paystack_transfer_code?: string | null
          processed_at?: string | null
          reference: string
          reversal_ledger_tx_id?: string | null
          status?: string
          transfer_fee_kobo?: number
          updated_at?: string
          user_id: string
          wallet_id: string
        }
        Update: {
          account_name?: string
          account_number?: string
          amount_kobo?: number
          bank_code?: string
          bank_name?: string | null
          created_at?: string
          debit_ledger_tx_id?: string | null
          failure_reason?: string | null
          id?: string
          paystack_recipient_code?: string
          paystack_transfer_code?: string | null
          processed_at?: string | null
          reference?: string
          reversal_ledger_tx_id?: string | null
          status?: string
          transfer_fee_kobo?: number
          updated_at?: string
          user_id?: string
          wallet_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payout_requests_debit_ledger_tx_id_fkey"
            columns: ["debit_ledger_tx_id"]
            isOneToOne: false
            referencedRelation: "ledger_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_requests_reversal_ledger_tx_id_fkey"
            columns: ["reversal_ledger_tx_id"]
            isOneToOne: false
            referencedRelation: "ledger_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payout_requests_wallet_id_fkey"
            columns: ["wallet_id"]
            isOneToOne: false
            referencedRelation: "wallets"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_change_requests: {
        Row: {
          admin_note: string | null
          created_at: string
          id: string
          reason: string
          request_type: string
          requested_details: NonNullable<Json>
          resolved_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          created_at?: string
          id?: string
          reason: string
          request_type: string
          requested_details?: NonNullable<Json>
          resolved_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_note?: string | null
          created_at?: string
          id?: string
          reason?: string
          request_type?: string
          requested_details?: NonNullable<Json>
          resolved_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_change_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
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
          payout_account_verified_at: string | null
          payout_bank_code: string | null
          payout_bank_name: string | null
          payout_name_match: string | null
          payout_recipient_code: string | null
          payout_updated_at: string | null
          rating: number
          rating_count: number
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
          license_number?: string | null
          lifetime_deliveries?: number
          nin_hash: string
          on_time_rate?: number
          payout_account_name?: string | null
          payout_account_number?: string | null
          payout_account_verified_at?: string | null
          payout_bank_code?: string | null
          payout_bank_name?: string | null
          payout_name_match?: string | null
          payout_recipient_code?: string | null
          payout_updated_at?: string | null
          rating?: number
          rating_count?: number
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
          payout_account_verified_at?: string | null
          payout_bank_code?: string | null
          payout_bank_name?: string | null
          payout_name_match?: string | null
          payout_recipient_code?: string | null
          payout_updated_at?: string | null
          rating?: number
          rating_count?: number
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
      user_payout_accounts: {
        Row: {
          account_name: string
          account_number: string
          bank_code: string
          bank_name: string | null
          created_at: string
          name_match: string
          recipient_code: string
          updated_at: string
          user_id: string
          verified_at: string
        }
        ComputedFields: never
        Insert: {
          account_name: string
          account_number: string
          bank_code: string
          bank_name?: string | null
          created_at?: string
          name_match?: string
          recipient_code: string
          updated_at?: string
          user_id: string
          verified_at?: string
        }
        Update: {
          account_name?: string
          account_number?: string
          bank_code?: string
          bank_name?: string | null
          created_at?: string
          name_match?: string
          recipient_code?: string
          updated_at?: string
          user_id?: string
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_payout_accounts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_settings: {
        Row: {
          created_at: string
          default_vehicle_class: string
          notify_bidding_offers: boolean
          notify_marketing: boolean
          notify_order_updates: boolean
          notify_payments: boolean
          preferred_nav_app: string
          push_enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_vehicle_class?: string
          notify_bidding_offers?: boolean
          notify_marketing?: boolean
          notify_order_updates?: boolean
          notify_payments?: boolean
          preferred_nav_app?: string
          push_enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          default_vehicle_class?: string
          notify_bidding_offers?: boolean
          notify_marketing?: boolean
          notify_order_updates?: boolean
          notify_payments?: boolean
          preferred_nav_app?: string
          push_enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_settings_user_id_fkey"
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
          company_name: string | null
          hub_city: string | null
          created_at: string
          deleted_at: string | null
          deletion_reason: string | null
          deletion_requested_at: string | null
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
          company_name?: string | null
          hub_city?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_reason?: string | null
          deletion_requested_at?: string | null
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
          company_name?: string | null
          hub_city?: string | null
          created_at?: string
          deleted_at?: string | null
          deletion_reason?: string | null
          deletion_requested_at?: string | null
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
      webhook_events: {
        Row: {
          error_message: string | null
          event_key: string
          event_type: string
          id: string
          payload: NonNullable<Json>
          processed_at: string | null
          provider: string
          received_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          error_message?: string | null
          event_key: string
          event_type: string
          id?: string
          payload: NonNullable<Json>
          processed_at?: string | null
          provider?: string
          received_at?: string
          status?: string
        }
        Update: {
          error_message?: string | null
          event_key?: string
          event_type?: string
          id?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          provider?: string
          received_at?: string
          status?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      credit_wallet_atomic: {
        Args: {
          p_amount_ngn: number
          p_delivery_id?: string
          p_metadata?: Json
          p_reference: string
          p_tx_type: string
          p_user_id: string
        }
        Returns: {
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
        SetofOptions: {
          from: "*"
          to: "ledger_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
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
      reserve_withdrawal_atomic: {
        Args: {
          p_amount_ngn: number
          p_metadata?: Json
          p_reference: string
          p_user_id: string
        }
        Returns: {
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
        SetofOptions: {
          from: "*"
          to: "ledger_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reverse_withdrawal_atomic: {
        Args: {
          p_original_reference: string
          p_reason?: string
          p_reversal_reference: string
        }
        Returns: {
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
        SetofOptions: {
          from: "*"
          to: "ledger_transactions"
          isOneToOne: true
          isSetofReturn: false
        }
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
