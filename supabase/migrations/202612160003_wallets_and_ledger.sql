-- 1. User Wallets (Senders, Merchants, Riders, Fleet Owners)
CREATE TABLE public.wallets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    available_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (available_balance >= 0),
    escrow_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (escrow_balance >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'NGN',
    is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER set_wallets_updated_at
    BEFORE UPDATE ON public.wallets
    FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at();

-- Auto-create a Naira wallet whenever a new user is created
CREATE OR REPLACE FUNCTION create_wallet_for_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.wallets (user_id) VALUES (NEW.id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER on_user_created_create_wallet
    AFTER INSERT ON public.users
    FOR EACH ROW EXECUTE FUNCTION create_wallet_for_new_user();

-- 2. Rider Daily Commission Cap Tracker (₦3,500 Daily Ceiling)
CREATE TABLE public.daily_commission_trackers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rider_id UUID NOT NULL REFERENCES public.rider_profiles(id) ON DELETE CASCADE,
    tracking_date DATE NOT NULL DEFAULT CURRENT_DATE,
    commission_paid_ngn NUMERIC(10, 2) NOT NULL DEFAULT 0.00 CHECK (commission_paid_ngn >= 0),
    daily_cap_ngn NUMERIC(10, 2) NOT NULL DEFAULT 3500.00,
    cap_reached BOOLEAN GENERATED ALWAYS AS (commission_paid_ngn >= daily_cap_ngn) STORED,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (rider_id, tracking_date)
);

-- 3. Immutable Double-Entry Ledger Transactions
CREATE TABLE public.ledger_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet_id UUID NOT NULL REFERENCES public.wallets(id),
    delivery_id UUID REFERENCES public.deliveries(id),
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    balance_before NUMERIC(14, 2) NOT NULL,
    balance_after NUMERIC(14, 2) NOT NULL,
    tx_type VARCHAR(40) NOT NULL CHECK (
        tx_type IN (
            'WALLET_TOPUP',
            'DELIVERY_ESCROW_HOLD',
            'DELIVERY_FEE_CREDIT',
            'PLATFORM_COMMISSION_DEBIT',
            'POD_MERCHANT_ESCROW_CREDIT',
            'FLEET_REMITTANCE_SPLIT',
            'BANK_PAYOUT_WITHDRAWAL',
            'CANCELLATION_COMPENSATION',
            'REFUND_CREDIT'
        )
    ),
    reference VARCHAR(120) UNIQUE NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ledger_wallet ON public.ledger_transactions(wallet_id, created_at DESC);
CREATE INDEX idx_ledger_delivery ON public.ledger_transactions(delivery_id);

-- Security Guardrail: Prevent any UPDATE or DELETE on immutable ledger rows
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ledger_transactions is append-only; updates and deletes are forbidden';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER enforce_immutable_ledger
    BEFORE UPDATE OR DELETE ON public.ledger_transactions
    FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();