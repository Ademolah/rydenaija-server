-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA extensions;

-- Automatic updated_at timestamp trigger function
CREATE OR REPLACE FUNCTION trigger_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Core Users Table (Linked 1:1 with Supabase auth.users)
CREATE TABLE public.users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    phone_number VARCHAR(20) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE,
    full_name VARCHAR(150) NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'SENDER'
        CHECK (role IN ('SENDER', 'MERCHANT', 'RIDER', 'FLEET_OWNER', 'ADMIN')),
    kyc_tier SMALLINT NOT NULL DEFAULT 1 CHECK (kyc_tier IN (1, 2)),
    nin_hash VARCHAR(128) UNIQUE,
    bvn_verified BOOLEAN NOT NULL DEFAULT FALSE,
    cac_number VARCHAR(50),
    profile_photo_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER set_users_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 2. Dispatch Rider Profiles
CREATE TABLE public.rider_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    license_number VARCHAR(50) UNIQUE NOT NULL,
    lasdri_card_number VARCHAR(50),
    lassra_id VARCHAR(50),
    nin_hash VARCHAR(128) UNIQUE NOT NULL,
    kyc_status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (kyc_status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED')),
    is_pro BOOLEAN NOT NULL DEFAULT FALSE,
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    goods_in_transit_verified BOOLEAN NOT NULL DEFAULT FALSE,
    rating NUMERIC(3, 2) NOT NULL DEFAULT 5.00 CHECK (rating >= 1.00 AND rating <= 5.00),
    on_time_rate NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
    lifetime_deliveries INT NOT NULL DEFAULT 0,
    payout_account_number VARCHAR(20),
    payout_bank_code VARCHAR(10),
    payout_account_name VARCHAR(150),
    dva_account_number VARCHAR(20) UNIQUE,
    dva_bank_name VARCHAR(80),
    guarantor_1_name VARCHAR(150),
    guarantor_1_phone VARCHAR(20),
    guarantor_2_name VARCHAR(150),
    guarantor_2_phone VARCHAR(20),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER set_rider_profiles_updated_at
    BEFORE UPDATE ON public.rider_profiles
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 3. Fleet Vehicles & Dispatch Bikes
CREATE TABLE public.fleet_vehicles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rider_id UUID NOT NULL REFERENCES public.rider_profiles(id) ON DELETE CASCADE,
    fleet_owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    vehicle_class VARCHAR(20) NOT NULL
        CHECK (vehicle_class IN ('BIKE', 'MINI_VAN', 'TRUCK')),
    plate_number VARCHAR(20) UNIQUE NOT NULL,
    make_model VARCHAR(100) NOT NULL,
    fuel_type VARCHAR(10) NOT NULL DEFAULT 'PMS'
        CHECK (fuel_type IN ('PMS', 'CNG', 'EV')),
    box_capacity_liters INT NOT NULL DEFAULT 55 CHECK (box_capacity_liters > 0),
    is_box_inspected BOOLEAN NOT NULL DEFAULT FALSE,
    roadworthiness_expiry DATE NOT NULL,
    insurance_expiry DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fleet_vehicles_rider ON public.fleet_vehicles(rider_id);
CREATE INDEX idx_fleet_vehicles_owner ON public.fleet_vehicles(fleet_owner_id);

CREATE TRIGGER set_fleet_vehicles_updated_at
    BEFORE UPDATE ON public.fleet_vehicles
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 4. Fuel Index Configurations (FairBand Pricing Inputs)
CREATE TABLE public.fuel_index_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_code VARCHAR(10) NOT NULL, -- 'LOS', 'ABV', 'PHC'
    fuel_type VARCHAR(10) NOT NULL CHECK (fuel_type IN ('PMS', 'CNG', 'EV')),
    price_per_unit NUMERIC(10, 2) NOT NULL CHECK (price_per_unit > 0),
    base_wear_tear_per_km NUMERIC(10, 2) NOT NULL CHECK (base_wear_tear_per_km >= 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (city_code, fuel_type)
);

CREATE TRIGGER set_fuel_index_updated_at
    BEFORE UPDATE ON public.fuel_index_configs
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();