-- Migration: Upgrade recurring task rules for production scheduling, Advance Tax, multi-client scope, idempotency, and tier limits
-- Date: 2026-12-28

-- 1. Evolve recurring_task_rules table
ALTER TABLE public.recurring_task_rules
    ADD COLUMN IF NOT EXISTS compliance_category text,
    ADD COLUMN IF NOT EXISTS execution_month smallint,
    ADD COLUMN IF NOT EXISTS quarter_trigger_mode text NOT NULL DEFAULT 'post_quarter_end',
    ADD COLUMN IF NOT EXISTS assignment_mode text NOT NULL DEFAULT 'smart',
    ADD COLUMN IF NOT EXISTS due_days_offset smallint NOT NULL DEFAULT 15,
    ADD COLUMN IF NOT EXISTS start_date date NOT NULL DEFAULT CURRENT_DATE,
    ADD COLUMN IF NOT EXISTS next_run_date date NOT NULL DEFAULT CURRENT_DATE,
    ADD COLUMN IF NOT EXISTS last_period_key text,
    ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- Make legacy client_id nullable now that multi-client rules use recurring_rule_clients
ALTER TABLE public.recurring_task_rules
    ALTER COLUMN client_id DROP NOT NULL;

-- Constraints (idempotent guards via DO blocks)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_execution_month_range'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_execution_month_range
            CHECK (execution_month IS NULL OR (execution_month >= 1 AND execution_month <= 12));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_execution_month_by_freq'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_execution_month_by_freq
            CHECK (
                (frequency = 'yearly' AND execution_month IS NOT NULL)
                OR (frequency <> 'yearly' AND execution_month IS NULL)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_quarter_trigger_mode'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_quarter_trigger_mode
            CHECK (quarter_trigger_mode IN ('post_quarter_end', 'quarter_end_month'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_adv_tax_day_limit'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_adv_tax_day_limit
            CHECK (
                quarter_trigger_mode <> 'quarter_end_month'
                OR (execution_day >= 1 AND execution_day <= 15)
            );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_assignment_mode'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_assignment_mode
            CHECK (assignment_mode IN ('smart', 'fixed_staff'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_recurring_due_days_offset'
    ) THEN
        ALTER TABLE public.recurring_task_rules
            ADD CONSTRAINT chk_recurring_due_days_offset
            CHECK (due_days_offset >= 0 AND due_days_offset <= 365);
    END IF;
END $$;

-- 2. Join table for explicit client enrollment per recurring rule (with real FK cascades)
CREATE TABLE IF NOT EXISTS public.recurring_rule_clients (
    rule_id uuid NOT NULL REFERENCES public.recurring_task_rules(id) ON DELETE CASCADE,
    client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    firm_id uuid NOT NULL REFERENCES public.firms(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (rule_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_recurring_rule_clients_firm_client
    ON public.recurring_rule_clients (firm_id, client_id);

-- Migrate any legacy single-client rows into recurring_rule_clients
INSERT INTO public.recurring_rule_clients (rule_id, client_id, firm_id)
SELECT id, client_id, firm_id
FROM public.recurring_task_rules
WHERE client_id IS NOT NULL
ON CONFLICT (rule_id, client_id) DO NOTHING;

-- Backfill compliance_category from linked compliance_type where missing
UPDATE public.recurring_task_rules r
SET compliance_category = ct.category
FROM public.compliance_types ct
WHERE r.compliance_type_id = ct.id
  AND r.compliance_category IS NULL;

-- Backfill assignment_mode for legacy rules that explicitly set staff_id
UPDATE public.recurring_task_rules
SET assignment_mode = 'fixed_staff'
WHERE staff_id IS NOT NULL
  AND assignment_mode = 'smart';

-- 3. Idempotency columns & partial unique index on tasks
ALTER TABLE public.tasks
    ADD COLUMN IF NOT EXISTS recurring_rule_id uuid REFERENCES public.recurring_task_rules(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS recurring_period_key text;

-- Postgres 15+ NULLS NOT DISTINCT protects custom rules where compliance_type_id IS NULL
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_recurring_idempotency
    ON public.tasks (recurring_rule_id, client_id, compliance_type_id, recurring_period_key)
    NULLS NOT DISTINCT
    WHERE recurring_rule_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_recurring_rules_due
    ON public.recurring_task_rules (next_run_date)
    WHERE is_active = true;

-- 4. Drop broken legacy SQL date helper so scheduling logic has a single source of truth in TypeScript
DROP FUNCTION IF EXISTS public.get_next_generation_date(integer, text, timestamptz);

-- 5. Enforce subscription tier limit (Free tier: max 2 active recurring rules; Growth: unlimited)
CREATE OR REPLACE FUNCTION public.enforce_recurring_rule_tier_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_tier text;
    v_status text;
    v_end_date timestamptz;
    v_effective_tier text;
    v_active_count integer;
BEGIN
    IF NEW.is_active IS NOT TRUE THEN
        RETURN NEW;
    END IF;

    -- On UPDATE, skip if rule was already active and firm hasn't changed
    IF TG_OP = 'UPDATE' AND OLD.is_active IS TRUE AND OLD.firm_id = NEW.firm_id THEN
        RETURN NEW;
    END IF;

    SELECT subscription_tier, subscription_status, subscription_end_date
      INTO v_tier, v_status, v_end_date
      FROM public.firms
     WHERE id = NEW.firm_id;

    v_effective_tier := COALESCE(v_tier, 'free');
    IF v_status IN ('inactive', 'past_due') THEN
        v_effective_tier := 'free';
    ELSIF v_status = 'cancelled' AND v_end_date IS NOT NULL AND now() > v_end_date THEN
        v_effective_tier := 'free';
    END IF;

    IF v_effective_tier = 'free' THEN
        SELECT COUNT(*) INTO v_active_count
          FROM public.recurring_task_rules
         WHERE firm_id = NEW.firm_id
           AND is_active = true
           AND (TG_OP = 'INSERT' OR id <> NEW.id);

        IF v_active_count >= 2 THEN
            RAISE EXCEPTION 'Free tier allows a maximum of 2 active recurring task rules. Upgrade to Growth for unlimited rules.'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_recurring_rule_tier_limit ON public.recurring_task_rules;
CREATE TRIGGER trg_enforce_recurring_rule_tier_limit
    BEFORE INSERT OR UPDATE OF is_active, firm_id
    ON public.recurring_task_rules
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_recurring_rule_tier_limit();

-- 6. Standardize RLS policies using get_my_firm_id()
ALTER TABLE public.recurring_task_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_rule_clients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their firm's recurring rules" ON public.recurring_task_rules;
DROP POLICY IF EXISTS "Partners and managers can create recurring rules" ON public.recurring_task_rules;
DROP POLICY IF EXISTS "Partners and managers can update recurring rules" ON public.recurring_task_rules;
DROP POLICY IF EXISTS "Partners and managers can delete recurring rules" ON public.recurring_task_rules;

CREATE POLICY "Users can view their firm's recurring rules"
    ON public.recurring_task_rules FOR SELECT
    TO authenticated
    USING (firm_id = public.get_my_firm_id());

CREATE POLICY "Partners and managers can create recurring rules"
    ON public.recurring_task_rules FOR INSERT
    TO authenticated
    WITH CHECK (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    );

CREATE POLICY "Partners and managers can update recurring rules"
    ON public.recurring_task_rules FOR UPDATE
    TO authenticated
    USING (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    )
    WITH CHECK (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    );

CREATE POLICY "Partners and managers can delete recurring rules"
    ON public.recurring_task_rules FOR DELETE
    TO authenticated
    USING (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    );

-- RLS for recurring_rule_clients
DROP POLICY IF EXISTS "Users can view their firm's recurring rule clients" ON public.recurring_rule_clients;
DROP POLICY IF EXISTS "Partners and managers can manage recurring rule clients" ON public.recurring_rule_clients;

CREATE POLICY "Users can view their firm's recurring rule clients"
    ON public.recurring_rule_clients FOR SELECT
    TO authenticated
    USING (firm_id = public.get_my_firm_id());

CREATE POLICY "Partners and managers can manage recurring rule clients"
    ON public.recurring_rule_clients FOR ALL
    TO authenticated
    USING (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    )
    WITH CHECK (
        firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    );

-- Allow managers (in addition to partners) to view recurring_task_generation logs for their firm
DROP POLICY IF EXISTS "Managers can view recurring automation logs" ON public.automation_logs;
CREATE POLICY "Managers can view recurring automation logs"
    ON public.automation_logs FOR SELECT
    TO authenticated
    USING (
        type = 'recurring_task_generation'
        AND firm_id = public.get_my_firm_id()
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = auth.uid() AND role IN ('partner', 'manager')
        )
    );

COMMENT ON TABLE public.recurring_rule_clients IS 'Maps recurring task rules to the specific clients enrolled in them';
