-- 1. Core Deliveries Table
CREATE TABLE public.deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tracking_code VARCHAR(16) UNIQUE NOT NULL, -- e.g. 'RYD-849201'
    city_code VARCHAR(10) NOT NULL DEFAULT 'LOS',
    sender_id UUID NOT NULL REFERENCES public.users(id),
    rider_id UUID REFERENCES public.rider_profiles(id),
    vehicle_id UUID REFERENCES public.fleet_vehicles(id),

    status VARCHAR(30) NOT NULL DEFAULT 'ORDER_CREATED'
        CHECK (status IN (
            'ORDER_CREATED',
            'FAIRBAND_OPEN',
            'ASSIGNED',
            'RIDER_AT_PICKUP',
            'PICKED_UP',
            'IN_TRANSIT',
            'RIDER_AT_DROPOFF',
            'DELIVERED',
            'CANCELLED',
            'DISPUTED'
        )),

    delivery_mode VARCHAR(20) NOT NULL DEFAULT 'EXPRESS'
        CHECK (delivery_mode IN ('EXPRESS', 'SMART_BATCH')),
    vehicle_class_requested VARCHAR(20) NOT NULL DEFAULT 'BIKE'
        CHECK (vehicle_class_requested IN ('BIKE', 'MINI_VAN', 'TRUCK')),
    package_category VARCHAR(30) NOT NULL DEFAULT 'STANDARD_PARCEL'
        CHECK (package_category IN ('STANDARD_PARCEL', 'FRAGILE_CAKE_ELECTRONICS', 'COLD_CHAIN_FOOD')),
    package_description TEXT,

    -- FairBand Corridor & Agreed Fare (in Naira)
    fairband_floor NUMERIC(12, 2) NOT NULL CHECK (fairband_floor > 0),
    fairband_recommended NUMERIC(12, 2) NOT NULL CHECK (fairband_recommended >= fairband_floor),
    fairband_ceiling NUMERIC(12, 2) NOT NULL CHECK (fairband_ceiling >= fairband_recommended),
    sender_offer_fee NUMERIC(12, 2) NOT NULL CHECK (sender_offer_fee > 0),
    agreed_delivery_fee NUMERIC(12, 2),
    distance_km NUMERIC(8, 2) NOT NULL CHECK (distance_km > 0),

    -- Pay-on-Delivery (PoD) Escrow Fields
    payment_method VARCHAR(20) NOT NULL DEFAULT 'WALLET'
        CHECK (payment_method IN ('WALLET', 'CARD', 'BANK_TRANSFER', 'POD_ESCROW')),
    is_pod BOOLEAN NOT NULL DEFAULT FALSE,
    pod_item_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (pod_item_amount >= 0),
    pod_dva_account VARCHAR(20),
    pod_settled BOOLEAN NOT NULL DEFAULT FALSE,

    -- Geospatial Coordinates (SRID 4326 = WGS84 GPS)
    pickup_location extensions.GEOMETRY(Point, 4326) NOT NULL,
dropoff_location extensions.GEOMETRY(Point, 4326) NOT NULL,
    pickup_address TEXT NOT NULL,
    dropoff_address TEXT NOT NULL,

    -- Recipient & SafeDrop Dual-PIN Custody
    recipient_name VARCHAR(150) NOT NULL,
    recipient_phone VARCHAR(20) NOT NULL,
    pickup_pin CHAR(4) NOT NULL,
    dropoff_pin CHAR(4) NOT NULL,
    pickup_photo_url TEXT,
    dropoff_photo_url TEXT,
    live_tracking_token VARCHAR(64) UNIQUE NOT NULL,

    cancellation_reason TEXT,
    cancelled_by UUID REFERENCES public.users(id),
    assigned_at TIMESTAMPTZ,
    picked_up_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_deliveries_sender ON public.deliveries(sender_id, created_at DESC);
CREATE INDEX idx_deliveries_rider ON public.deliveries(rider_id, status);
CREATE INDEX idx_deliveries_status ON public.deliveries(status);
CREATE INDEX idx_deliveries_pickup_geo ON public.deliveries USING GIST (pickup_location);
CREATE INDEX idx_deliveries_dropoff_geo ON public.deliveries USING GIST (dropoff_location);

CREATE TRIGGER set_deliveries_updated_at
    BEFORE UPDATE ON public.deliveries
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- 2. FairBand 15-Second Counter-Offer Bids Table
CREATE TABLE public.delivery_bids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    delivery_id UUID NOT NULL REFERENCES public.deliveries(id) ON DELETE CASCADE,
    rider_id UUID NOT NULL REFERENCES public.rider_profiles(id) ON DELETE CASCADE,
    offered_fee NUMERIC(12, 2) NOT NULL CHECK (offered_fee > 0),
    eta_minutes INT NOT NULL CHECK (eta_minutes > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (delivery_id, rider_id)
);

CREATE INDEX idx_delivery_bids_delivery ON public.delivery_bids(delivery_id, status);