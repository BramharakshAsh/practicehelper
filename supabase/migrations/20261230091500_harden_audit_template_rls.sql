-- Migration: Protect global system audit templates (firm_id IS NULL) from firm edits/deletes
-- Date: 2026-12-30

ALTER TABLE public.audit_plan_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_template_items ENABLE ROW LEVEL SECURITY;

-- Drop overly broad FOR ALL policies that allowed modifying/deleting firm_id IS NULL presets
DROP POLICY IF EXISTS "Tenant isolation for audit_templates" ON public.audit_plan_templates;
DROP POLICY IF EXISTS "Tenant isolation for audit_template_items" ON public.audit_template_items;

-- audit_plan_templates: Everyone in the firm can view system presets + their own firm's templates
CREATE POLICY "View system and firm audit templates"
    ON public.audit_plan_templates FOR SELECT
    TO authenticated
    USING (
        firm_id IS NULL
        OR firm_id = (SELECT public.get_my_firm_id())
    );

-- Only own-firm templates can be created, updated, or deleted (system presets are read-only)
CREATE POLICY "Create firm audit templates"
    ON public.audit_plan_templates FOR INSERT
    TO authenticated
    WITH CHECK (
        firm_id = (SELECT public.get_my_firm_id())
    );

CREATE POLICY "Update firm audit templates"
    ON public.audit_plan_templates FOR UPDATE
    TO authenticated
    USING (
        firm_id = (SELECT public.get_my_firm_id())
    )
    WITH CHECK (
        firm_id = (SELECT public.get_my_firm_id())
    );

CREATE POLICY "Delete firm audit templates"
    ON public.audit_plan_templates FOR DELETE
    TO authenticated
    USING (
        firm_id = (SELECT public.get_my_firm_id())
        AND EXISTS (
            SELECT 1 FROM public.users
            WHERE id = (SELECT auth.uid()) AND role IN ('partner', 'manager')
        )
    );

-- audit_template_items: Read items belonging to system presets or own firm templates
CREATE POLICY "View system and firm audit template items"
    ON public.audit_template_items FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.audit_plan_templates t
            WHERE t.id = audit_template_items.template_id
              AND (t.firm_id IS NULL OR t.firm_id = (SELECT public.get_my_firm_id()))
        )
    );

-- Only own-firm template items can be created, updated, or deleted
CREATE POLICY "Create firm audit template items"
    ON public.audit_template_items FOR INSERT
    TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.audit_plan_templates t
            WHERE t.id = audit_template_items.template_id
              AND t.firm_id = (SELECT public.get_my_firm_id())
        )
    );

CREATE POLICY "Update firm audit template items"
    ON public.audit_template_items FOR UPDATE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.audit_plan_templates t
            WHERE t.id = audit_template_items.template_id
              AND t.firm_id = (SELECT public.get_my_firm_id())
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.audit_plan_templates t
            WHERE t.id = audit_template_items.template_id
              AND t.firm_id = (SELECT public.get_my_firm_id())
        )
    );

CREATE POLICY "Delete firm audit template items"
    ON public.audit_template_items FOR DELETE
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.audit_plan_templates t
            WHERE t.id = audit_template_items.template_id
              AND t.firm_id = (SELECT public.get_my_firm_id())
              AND EXISTS (
                  SELECT 1 FROM public.users
                  WHERE id = (SELECT auth.uid()) AND role IN ('partner', 'manager')
              )
        )
    );
