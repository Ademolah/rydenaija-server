CREATE TABLE IF NOT EXISTS public.rider_kyc_review_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_profile_id uuid NOT NULL REFERENCES public.rider_profiles(id) ON DELETE CASCADE,
  rider_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reviewer_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  previous_status text NOT NULL,
  new_status text NOT NULL CHECK (new_status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED')),
  reason text,
  readiness_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_kyc_review_logs_rider_profile
  ON public.rider_kyc_review_logs (rider_profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rider_kyc_review_logs_created
  ON public.rider_kyc_review_logs (created_at DESC);

ALTER TABLE public.rider_kyc_review_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rider_kyc_review_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rider_kyc_review_logs TO service_role;
