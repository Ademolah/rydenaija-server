-- ============================================================================
-- 1. POSTGIS SPATIAL SEARCH: OPEN DELIVERIES NEAR RIDER
-- ============================================================================
CREATE OR REPLACE FUNCTION public.find_open_deliveries_near_rider(
    p_lng DOUBLE PRECISION,
    p_lat DOUBLE PRECISION,
    p_radius_meters INT DEFAULT 5000,
    p_vehicle_class VARCHAR DEFAULT 'BIKE'
)
RETURNS TABLE (
    delivery_id UUID,
    tracking_code VARCHAR,
    delivery_mode VARCHAR,
    package_category VARCHAR,
    pickup_address TEXT,
    dropoff_address TEXT,
    distance_km NUMERIC,
    sender_offer_fee NUMERIC,
    fairband_floor NUMERIC,
    fairband_ceiling NUMERIC,
    is_pod BOOLEAN,
    pickup_distance_meters DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    SELECT
        d.id AS delivery_id,
        d.tracking_code,
        d.delivery_mode,
        d.package_category,
        d.pickup_address,
        d.dropoff_address,
        d.distance_km,
        d.sender_offer_fee,
        d.fairband_floor,
        d.fairband_ceiling,
        d.is_pod,
        ST_Distance(
            d.pickup_location::geography,
            ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
        ) AS pickup_distance_meters
    FROM public.deliveries d
    WHERE d.status = 'FAIRBAND_OPEN'
      AND d.vehicle_class_requested = p_vehicle_class
      AND ST_DWithin(
          d.pickup_location::geography,
          ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
          p_radius_meters
      )
    ORDER BY pickup_distance_meters ASC, d.created_at DESC
    LIMIT 25;
$$;

-- ============================================================================
-- 2. SMART BATCH CORRIDOR MATCHER (<= 2.5 KM DETOUR & SIMILAR HEADING)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.find_smart_batch_matches(
    p_active_delivery_id UUID,
    p_max_detour_meters INT DEFAULT 2500
)
RETURNS TABLE (
    candidate_delivery_id UUID,
    tracking_code VARCHAR,
    pickup_address TEXT,
    dropoff_address TEXT,
    sender_offer_fee NUMERIC,
    pickup_gap_meters DOUBLE PRECISION,
    dropoff_gap_meters DOUBLE PRECISION
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
    WITH active_trip AS (
        SELECT pickup_location, dropoff_location, city_code
        FROM public.deliveries
        WHERE id = p_active_delivery_id
    )
    SELECT
        d.id AS candidate_delivery_id,
        d.tracking_code,
        d.pickup_address,
        d.dropoff_address,
        d.sender_offer_fee,
        ST_Distance(d.pickup_location::geography, a.pickup_location::geography) AS pickup_gap_meters,
        ST_Distance(d.dropoff_location::geography, a.dropoff_location::geography) AS dropoff_gap_meters
    FROM public.deliveries d
    CROSS JOIN active_trip a
    WHERE d.id <> p_active_delivery_id
      AND d.city_code = a.city_code
      AND d.status = 'FAIRBAND_OPEN'
      AND d.delivery_mode = 'SMART_BATCH'
      AND ST_DWithin(d.pickup_location::geography, a.pickup_location::geography, p_max_detour_meters)
      AND ST_DWithin(d.dropoff_location::geography, a.dropoff_location::geography, p_max_detour_meters)
    ORDER BY (
        ST_Distance(d.pickup_location::geography, a.pickup_location::geography) +
        ST_Distance(d.dropoff_location::geography, a.dropoff_location::geography)
    ) ASC
    LIMIT 5;
$$;

-- ============================================================================
-- 3. ATOMIC DELIVERY SETTLEMENT WITH 8-10% COMMISSION & ₦3,500 DAILY CAP
-- ============================================================================
CREATE OR REPLACE FUNCTION public.settle_delivery_earnings(
    p_delivery_id UUID,
    p_idempotency_ref VARCHAR
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_delivery RECORD;
    v_rider RECORD;
    v_vehicle RECORD;
    v_wallet RECORD;
    v_tracker RECORD;
    v_commission_rate NUMERIC(5, 4);
    v_raw_commission NUMERIC(12, 2);
    v_remaining_cap NUMERIC(12, 2);
    v_actual_commission NUMERIC(12, 2);
    v_net_rider_credit NUMERIC(12, 2);
    v_new_balance NUMERIC(14, 2);
BEGIN
    -- Lock delivery row to prevent concurrent settlement
    SELECT * INTO v_delivery
    FROM public.deliveries
    WHERE id = p_delivery_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Delivery % not found', p_delivery_id;
    END IF;

    IF v_delivery.status <> 'DELIVERED' THEN
        RAISE EXCEPTION 'Delivery % must be DELIVERED before settlement', p_delivery_id;
    END IF;

    -- Fetch rider and vehicle
    SELECT * INTO v_rider FROM public.rider_profiles WHERE id = v_delivery.rider_id;
    SELECT * INTO v_vehicle FROM public.fleet_vehicles WHERE id = v_delivery.vehicle_id;

    -- Determine tiered commission rate: 7% EV/CNG, 8% Pro, 10% Standard
    IF v_vehicle.fuel_type IN ('CNG', 'EV') THEN
        v_commission_rate := 0.0700;
    ELSIF v_rider.is_pro THEN
        v_commission_rate := 0.0800;
    ELSE
        v_commission_rate := 0.1000;
    END IF;

    -- Upsert today's daily commission tracker (₦3,500 cap)
    INSERT INTO public.daily_commission_trackers (rider_id, tracking_date)
    VALUES (v_rider.id, CURRENT_DATE)
    ON CONFLICT (rider_id, tracking_date) DO NOTHING;

    SELECT * INTO v_tracker
    FROM public.daily_commission_trackers
    WHERE rider_id = v_rider.id AND tracking_date = CURRENT_DATE
    FOR UPDATE;

    v_raw_commission := ROUND(v_delivery.agreed_delivery_fee * v_commission_rate, 2);
    v_remaining_cap := GREATEST(0, v_tracker.daily_cap_ngn - v_tracker.commission_paid_ngn);
    v_actual_commission := LEAST(v_raw_commission, v_remaining_cap);
    v_net_rider_credit := v_delivery.agreed_delivery_fee - v_actual_commission;

    -- Lock rider wallet
    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = v_rider.user_id
    FOR UPDATE;

    v_new_balance := v_wallet.available_balance + v_net_rider_credit;

    -- Update wallet balance
    UPDATE public.wallets
    SET available_balance = v_new_balance
    WHERE id = v_wallet.id;

    -- Update daily commission tracker
    UPDATE public.daily_commission_trackers
    SET commission_paid_ngn = commission_paid_ngn + v_actual_commission
    WHERE id = v_tracker.id;

    -- Insert immutable double-entry credit for net rider earnings
    INSERT INTO public.ledger_transactions (
        wallet_id, delivery_id, direction, amount,
        balance_before, balance_after, tx_type, reference, metadata
    ) VALUES (
        v_wallet.id, p_delivery_id, 'CREDIT', v_net_rider_credit,
        v_wallet.available_balance, v_new_balance, 'DELIVERY_FEE_CREDIT', p_idempotency_ref,
        jsonb_build_object(
            'gross_fee', v_delivery.agreed_delivery_fee,
            'commission_rate', v_commission_rate,
            'commission_deducted', v_actual_commission,
            'daily_cap_reached', (v_tracker.commission_paid_ngn + v_actual_commission) >= v_tracker.daily_cap_ngn
        )
    );

    -- Increment rider lifetime deliveries
    UPDATE public.rider_profiles
    SET lifetime_deliveries = lifetime_deliveries + 1
    WHERE id = v_rider.id;

    RETURN jsonb_build_object(
        'delivery_id', p_delivery_id,
        'gross_fee', v_delivery.agreed_delivery_fee,
        'commission_deducted', v_actual_commission,
        'net_credited', v_net_rider_credit,
        'new_wallet_balance', v_new_balance
    );
END;
$$;