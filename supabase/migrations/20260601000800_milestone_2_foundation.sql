-- Migration: 20260601000800_milestone_2_foundation.sql

-- 1. Create emergency_audit_logs table
CREATE TABLE IF NOT EXISTS public.emergency_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    emergency_id UUID NOT NULL REFERENCES public.emergencies(id) ON DELETE CASCADE,
    actor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    previous_state TEXT,
    new_state TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. Permission Model for Audit Logs
ALTER TABLE public.emergency_audit_logs ENABLE ROW LEVEL SECURITY;

-- Only service_role and admins should see audit logs. 
CREATE POLICY "Admins and Service Role can view audit logs" ON public.emergency_audit_logs
    FOR SELECT TO service_role
    USING (true);

-- Revoke all direct mutations from authenticated/anon users. (They can only insert indirectly via RPCs).
REVOKE ALL ON public.emergency_audit_logs FROM authenticated;
REVOKE ALL ON public.emergency_audit_logs FROM anon;

-- 3. accept_emergency_v1 RPC
CREATE OR REPLACE FUNCTION public.accept_emergency_v1(p_emergency_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_emergency public.emergencies%ROWTYPE;
    v_caller_id UUID := auth.uid();
BEGIN
    -- 1. Validate Caller
    IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_UNAUTHORIZED',
            'message', 'User must be authenticated'
        );
    END IF;

    -- 2. Lock Row (SELECT ... FOR UPDATE)
    -- This enforces transaction atomicity and naturally queues concurrent requests.
    SELECT * INTO v_emergency
    FROM public.emergencies
    WHERE id = p_emergency_id
    FOR UPDATE;

    -- 3. Check Exists
    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_NOT_FOUND',
            'message', 'Emergency not found'
        );
    END IF;

    -- 4. Idempotency Check
    IF v_emergency.status = 'accepted' AND v_emergency.helper_id = v_caller_id THEN
        RETURN jsonb_build_object(
            'success', true,
            'error_code', null,
            'message', 'Already accepted by caller',
            'data', row_to_json(v_emergency)
        );
    END IF;

    -- 5. Business Logic Validation
    IF v_emergency.user_id = v_caller_id THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_SELF_ASSIGN',
            'message', 'Cannot accept your own emergency'
        );
    END IF;

    IF v_emergency.status != 'active' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_INVALID_STATE',
            'message', 'Emergency is no longer active'
        );
    END IF;

    IF v_emergency.helper_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_ALREADY_ACCEPTED',
            'message', 'Emergency has already been accepted by another responder'
        );
    END IF;

    -- 6. State Transition
    UPDATE public.emergencies
    SET status = 'accepted',
        helper_id = v_caller_id
    WHERE id = p_emergency_id
    RETURNING * INTO v_emergency;

    -- 7. Audit Log Insertion (within same transaction)
    INSERT INTO public.emergency_audit_logs (emergency_id, actor_id, previous_state, new_state, action)
    VALUES (p_emergency_id, v_caller_id, 'active', 'accepted', 'accept_emergency_v1');

    -- 8. Return Success
    RETURN jsonb_build_object(
        'success', true,
        'error_code', null,
        'message', 'Emergency accepted successfully',
        'data', row_to_json(v_emergency)
    );
EXCEPTION
    WHEN OTHERS THEN
        RETURN jsonb_build_object(
            'success', false,
            'error_code', 'E_INTERNAL_ERROR',
            'message', SQLERRM
        );
END;
$$;
