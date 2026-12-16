-- ============================================================================
-- 1. ENABLE ROW LEVEL SECURITY & REVOKE DEFAULT BROAD GRANTS
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuel_index_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_commission_trackers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_transactions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- Grant read-only privileges to authenticated clients (filtered by RLS policies below)
GRANT SELECT ON public.users TO authenticated;
GRANT UPDATE (full_name, email, profile_photo_url) ON public.users TO authenticated;
GRANT SELECT ON public.rider_profiles TO authenticated;
GRANT SELECT ON public.fleet_vehicles TO authenticated;
GRANT SELECT ON public.fuel_index_configs TO authenticated, anon;
GRANT SELECT ON public.deliveries TO authenticated;
GRANT SELECT ON public.delivery_bids TO authenticated;
GRANT SELECT ON public.wallets TO authenticated;
GRANT SELECT ON public.daily_commission_trackers TO authenticated;
GRANT SELECT ON public.ledger_transactions TO authenticated;

-- ============================================================================
-- 2. USERS & RIDER PROFILES POLICIES
-- ============================================================================
CREATE POLICY "Users can view their own profile"
    ON public.users FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = id);

CREATE POLICY "Users can update safe profile fields"
    ON public.users FOR UPDATE
    TO authenticated
    USING ((SELECT auth.uid()) = id)
    WITH CHECK ((SELECT auth.uid()) = id);

CREATE POLICY "Riders can view their own rider profile"
    ON public.rider_profiles FOR SELECT
    TO authenticated
    USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "Senders can view assigned rider public summary"
    ON public.rider_profiles FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.deliveries d
            WHERE d.rider_id = rider_profiles.id
              AND d.sender_id = (SELECT auth.uid())
              AND d.status IN ('ASSIGNED', 'RIDER_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'RIDER_AT_DROPOFF', 'DELIVERED')
        )
    );

-- ============================================================================
-- 3. FLEET VEHICLES & FUEL CONFIG POLICIES
-- ============================================================================
CREATE POLICY "Riders and fleet owners can view their vehicles"
    ON public.fleet_vehicles FOR SELECT
    TO authenticated
    USING (
        fleet_owner_id = (SELECT auth.uid())
        OR EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.id = fleet_vehicles.rider_id AND rp.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "Senders can view assigned delivery vehicle"
    ON public.fleet_vehicles FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.deliveries d
            WHERE d.vehicle_id = fleet_vehicles.id
              AND d.sender_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "Anyone can read active fuel index configs"
    ON public.fuel_index_configs FOR SELECT
    TO anon, authenticated
    USING (is_active = TRUE);

-- ============================================================================
-- 4. DELIVERIES & FAIRBAND BIDS POLICIES
-- ============================================================================
CREATE POLICY "Senders can view their own deliveries"
    ON public.deliveries FOR SELECT
    TO authenticated
    USING (sender_id = (SELECT auth.uid()));

CREATE POLICY "Assigned riders can view their deliveries"
    ON public.deliveries FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.id = deliveries.rider_id AND rp.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "Approved online riders can view open FairBand deliveries"
    ON public.deliveries FOR SELECT
    TO authenticated
    USING (
        status = 'FAIRBAND_OPEN'
        AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.user_id = (SELECT auth.uid())
              AND rp.kyc_status = 'APPROVED'
              AND rp.is_online = TRUE
        )
    );

CREATE POLICY "Senders and bidding riders can view bids on relevant deliveries"
    ON public.delivery_bids FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.deliveries d
            WHERE d.id = delivery_bids.delivery_id AND d.sender_id = (SELECT auth.uid())
        )
        OR EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.id = delivery_bids.rider_id AND rp.user_id = (SELECT auth.uid())
        )
    );

-- ============================================================================
-- 5. WALLETS, COMMISSION CAPS & LEDGER POLICIES (STRICT READ-ONLY)
-- ============================================================================
CREATE POLICY "Users can view their own wallet"
    ON public.wallets FOR SELECT
    TO authenticated
    USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Riders can view their daily commission cap tracker"
    ON public.daily_commission_trackers FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.id = daily_commission_trackers.rider_id
              AND rp.user_id = (SELECT auth.uid())
        )
    );

CREATE POLICY "Users can view their own ledger transactions"
    ON public.ledger_transactions FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.wallets w
            WHERE w.id = ledger_transactions.wallet_id
              AND w.user_id = (SELECT auth.uid())
        )
    );

-- ============================================================================
-- 6. PRIVATE STORAGE BUCKETS (KYC DOCUMENTS & PICKUP/DROP-OFF PROOF PHOTOS)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
    ('kyc-documents', 'kyc-documents', FALSE, 5242880, ARRAY['image/jpeg', 'image/png', 'application/pdf']),
    ('delivery-proofs', 'delivery-proofs', FALSE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Users upload KYC files to their own UID folder"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'kyc-documents'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY "Users read their own KYC files"
    ON storage.objects FOR SELECT
    TO authenticated
    USING (
        bucket_id = 'kyc-documents'
        AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    );

CREATE POLICY "Approved riders upload delivery proof photos"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'delivery-proofs'
        AND EXISTS (
            SELECT 1 FROM public.rider_profiles rp
            WHERE rp.user_id = (SELECT auth.uid()) AND rp.kyc_status = 'APPROVED'
        )
    );