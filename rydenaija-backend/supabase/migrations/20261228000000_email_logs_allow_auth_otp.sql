DO $$
DECLARE
  v_constraint text;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.email_logs'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%email_type%';

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.email_logs DROP CONSTRAINT %I', v_constraint);
  END IF;

  ALTER TABLE public.email_logs
    ADD CONSTRAINT email_logs_email_type_check
    CHECK (email_type IN ('WELCOME', 'WITHDRAWAL_SUCCESS', 'DELIVERY_COMPLETED', 'AUTH_OTP'));
END;
$$;
