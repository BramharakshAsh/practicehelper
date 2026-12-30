-- Migration: Add firm-level daily reporting controls, partner cleanup, and atomic RPC

-- 1. Add columns to public.firms
ALTER TABLE public.firms
    ADD COLUMN IF NOT EXISTS daily_reporting_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS unreported_days_lock_threshold integer NOT NULL DEFAULT 3;

ALTER TABLE public.firms
    DROP CONSTRAINT IF EXISTS chk_firms_unreported_lock_threshold;

ALTER TABLE public.firms
    ADD CONSTRAINT chk_firms_unreported_lock_threshold
    CHECK (unreported_days_lock_threshold BETWEEN 1 AND 30);

-- 2. One-time cleanup: exempt existing partner tasks and accounts
UPDATE public.tasks t
SET is_unreported = false
FROM public.users u
WHERE t.staff_id = u.id
  AND u.role = 'partner'
  AND t.is_unreported = true;

UPDATE public.users
SET unreported_days_count = 0,
    login_blocked = false
WHERE role = 'partner'
  AND (unreported_days_count > 0 OR login_blocked = true);

UPDATE public.staff s
SET unreported_days_count = 0,
    login_blocked = false
FROM public.users u
WHERE s.user_id = u.id
  AND u.role = 'partner'
  AND (s.unreported_days_count > 0 OR s.login_blocked = true);

-- 3. Atomic RPC for partners to update firm reporting settings.
--    When turning reporting OFF, atomically clears is_unreported flags on firm tasks
--    and unlocks / resets unreported_days_count on firm users and staff.
CREATE OR REPLACE FUNCTION public.update_firm_reporting_settings(
    p_daily_reporting_enabled boolean,
    p_unreported_days_lock_threshold integer
) RETURNS public.firms
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_firm_id uuid;
    v_user_role text;
    v_updated_firm public.firms;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_daily_reporting_enabled IS NULL THEN
        RAISE EXCEPTION 'daily_reporting_enabled must not be null';
    END IF;

    SELECT firm_id, role
    INTO v_user_firm_id, v_user_role
    FROM public.users
    WHERE id = auth.uid();

    IF v_user_firm_id IS NULL OR v_user_role <> 'partner' THEN
        RAISE EXCEPTION 'Only partners can update reporting settings';
    END IF;

    IF p_unreported_days_lock_threshold IS NULL
       OR p_unreported_days_lock_threshold < 1
       OR p_unreported_days_lock_threshold > 30 THEN
        RAISE EXCEPTION 'Lock threshold must be between 1 and 30 days';
    END IF;

    UPDATE public.firms
    SET daily_reporting_enabled = p_daily_reporting_enabled,
        unreported_days_lock_threshold = p_unreported_days_lock_threshold,
        updated_at = now()
    WHERE id = v_user_firm_id
    RETURNING * INTO v_updated_firm;

    IF v_updated_firm.id IS NULL THEN
        RAISE EXCEPTION 'Firm not found';
    END IF;

    IF NOT p_daily_reporting_enabled THEN
        UPDATE public.tasks
        SET is_unreported = false
        WHERE firm_id = v_user_firm_id
          AND is_unreported = true;

        UPDATE public.users
        SET login_blocked = false,
            unreported_days_count = 0
        WHERE firm_id = v_user_firm_id
          AND (login_blocked = true OR unreported_days_count > 0);

        UPDATE public.staff
        SET login_blocked = false,
            unreported_days_count = 0
        WHERE firm_id = v_user_firm_id
          AND (login_blocked = true OR unreported_days_count > 0);
    END IF;

    RETURN v_updated_firm;
END;
$$;

REVOKE ALL ON FUNCTION public.update_firm_reporting_settings(boolean, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_firm_reporting_settings(boolean, integer) TO authenticated;
