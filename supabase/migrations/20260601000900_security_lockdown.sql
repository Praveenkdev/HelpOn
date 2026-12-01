-- ============================================================
-- HelpOn Security Lockdown Migration (v1.0)
-- ============================================================
-- Fixes verified database security, privilege escalation, RLS recursion,
-- schema constraint, and private storage gaps without breaking the Core
-- Emergency Loop.

-- ============================================================
-- 1. Harden restrict_profile_updates(), defaults, & triggers
-- ============================================================
-- Ensure new profiles never default to admin.
ALTER TABLE public.profiles
    ALTER COLUMN is_admin SET DEFAULT false;

-- IMPORTANT: Run restrict_profile_updates() as SECURITY INVOKER so
-- `current_user` reflects the caller (`authenticated` vs `service_role`
-- vs `postgres` when invoked from SECURITY DEFINER triggers/RPCs such as
-- award_points_on_resolve() or redeem_reward_secure()).
CREATE OR REPLACE FUNCTION public.restrict_profile_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_is_privileged BOOLEAN;
BEGIN
    v_is_privileged := (
        current_user IN ('postgres', 'supabase_admin', 'service_role')
        OR COALESCE(auth.role(), '') = 'service_role'
    );

    IF NOT v_is_privileged THEN
        IF (NEW.is_admin IS DISTINCT FROM OLD.is_admin) THEN
            RAISE EXCEPTION 'Direct modification of admin privileges is not allowed.';
        END IF;

        IF (NEW.role IS DISTINCT FROM OLD.role) THEN
            RAISE EXCEPTION 'Direct modification of role is not allowed.';
        END IF;

        IF (NEW.is_blacklisted IS DISTINCT FROM OLD.is_blacklisted) THEN
            RAISE EXCEPTION 'Direct modification of blacklist status is not allowed.';
        END IF;

        IF (NEW.helps_given IS DISTINCT FROM OLD.helps_given) THEN
            RAISE EXCEPTION 'Direct modification of helps_given is not allowed.';
        END IF;

        IF (NEW.reports_count IS DISTINCT FROM OLD.reports_count) THEN
            RAISE EXCEPTION 'Direct modification of reports_count is not allowed.';
        END IF;

        IF (
            NEW.kyc_status IS DISTINCT FROM OLD.kyc_status
            OR NEW.verified IS DISTINCT FROM OLD.verified
            OR NEW.is_kyc_verified IS DISTINCT FROM OLD.is_kyc_verified
        ) THEN
            RAISE EXCEPTION 'Direct modification of KYC or verification status is restricted.';
        END IF;

        IF (COALESCE(NEW.points, 0) > COALESCE(OLD.points, 0) OR NEW.points IS DISTINCT FROM OLD.points) THEN
            RAISE EXCEPTION 'Direct points modification is not allowed. Points can only be earned or redeemed server-side.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_restrict_profile_fields ON public.profiles;
CREATE TRIGGER tr_restrict_profile_fields
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.restrict_profile_updates();

-- Harden award_points_on_resolve() with fixed search_path and ensure its
-- trigger is bound on public.emergencies.
CREATE OR REPLACE FUNCTION public.award_points_on_resolve()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    IF (NEW.status = 'resolved' AND (OLD.status IS DISTINCT FROM 'resolved') AND NEW.helper_id IS NOT NULL) THEN
        UPDATE public.profiles
        SET points = COALESCE(points, 0) + 20,
            helps_given = COALESCE(helps_given, 0) + 1
        WHERE id = NEW.helper_id;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_award_points_on_resolve ON public.emergencies;
CREATE TRIGGER tr_award_points_on_resolve
    AFTER UPDATE ON public.emergencies
    FOR EACH ROW
    EXECUTE FUNCTION public.award_points_on_resolve();

-- Ensure handle_new_user() creates unprivileged profiles automatically on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, points, helps_given, is_admin)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', NEW.email),
        0,
        0,
        false
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DO $$
BEGIN
    DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
    CREATE TRIGGER on_auth_user_created
        AFTER INSERT ON auth.users
        FOR EACH ROW
        EXECUTE FUNCTION public.handle_new_user();
EXCEPTION
    WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping auth.users trigger creation due to privileges.';
END;
$$;

-- ============================================================
-- 2. Lock down redeem_reward_secure() to service_role only
-- ============================================================
REVOKE EXECUTE ON FUNCTION public.redeem_reward_secure(UUID, VARCHAR, VARCHAR) FROM authenticated, anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_reward_secure(UUID, VARCHAR, VARCHAR) TO service_role;

-- ============================================================
-- 3. Enforce server-side admin check inside get_admin_stats()
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_admin_stats()
RETURNS JSON
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_is_admin BOOLEAN := false;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        IF v_caller_id IS NULL THEN
            RAISE EXCEPTION 'Authentication required.'
                USING ERRCODE = 'insufficient_privilege';
        END IF;

        SELECT COALESCE(is_admin, false) INTO v_is_admin
        FROM public.profiles
        WHERE id = v_caller_id;

        IF NOT COALESCE(v_is_admin, false) THEN
            RAISE EXCEPTION 'Admin privileges required.'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    RETURN json_build_object(
        'total_users',   (SELECT COUNT(*) FROM public.profiles),
        'active_sos',    (SELECT COUNT(*) FROM public.emergencies WHERE status = 'active'),
        'accepted_sos',  (SELECT COUNT(*) FROM public.emergencies WHERE status = 'accepted'),
        'resolved_sos',  (SELECT COUNT(*) FROM public.emergencies WHERE status = 'resolved'),
        'open_tickets',  (SELECT COUNT(*) FROM public.support_tickets WHERE status = 'open')
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_admin_stats() FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_admin_stats() TO authenticated, service_role;

-- ============================================================
-- 4. Tighten Profiles RLS & Provide Safe Projection View
-- ============================================================
DROP POLICY IF EXISTS "Profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Authenticated users can view profiles" ON public.profiles;

-- Restrict profiles reads to authenticated users (blocks anon scraping).
-- Note: Direct SELECT on profiles remains available to authenticated users in v1.0
-- so existing Core Emergency Loop joins (e.g. emergencies -> profiles(full_name)
-- and MapManager active helper queries) continue working without breaking FKs.
CREATE POLICY "Authenticated users can view profiles" ON public.profiles
    FOR SELECT TO authenticated
    USING (true);

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own unprivileged profile" ON public.profiles;
CREATE POLICY "Users can insert own unprivileged profile" ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() = id
        AND COALESCE(is_admin, false) = false
        AND COALESCE(is_blacklisted, false) = false
        AND COALESCE(points, 0) = 0
        AND COALESCE(helps_given, 0) = 0
        AND COALESCE(reports_count, 0) = 0
        AND COALESCE(verified, false) = false
        AND COALESCE(is_kyc_verified, false) = false
        AND COALESCE(kyc_status, 'unverified') = 'unverified'
        AND COALESCE(role, 'user') = 'user'
    );

REVOKE ALL ON public.profiles FROM anon;

-- Safe non-PII projection view for future v1.5+ directory/leaderboard reads
-- (excludes email, phone_number, is_admin, is_blacklisted, reports_count).
CREATE OR REPLACE VIEW public.public_profiles
WITH (security_invoker = true) AS
SELECT
    id,
    full_name,
    latitude,
    longitude,
    last_active,
    points,
    helps_given,
    kyc_status,
    verified
FROM public.profiles;

REVOKE ALL ON public.public_profiles FROM anon, PUBLIC;
GRANT SELECT ON public.public_profiles TO authenticated;

-- Tighten error_logs INSERT check to prevent user_id spoofing
DROP POLICY IF EXISTS "Allow public insert to error_logs" ON public.error_logs;
CREATE POLICY "Allow authenticated insert to error_logs" ON public.error_logs
    FOR INSERT TO authenticated
    WITH CHECK (user_id IS NULL OR auth.uid() = user_id);

-- ============================================================
-- 5. Fix Organizations & Organization Members RLS + Invite Join RPC
-- ============================================================
-- SECURITY DEFINER helpers eliminate self-referencing recursion on
-- public.organization_members (Postgres 42P17) and prevent invite_code leaks.
CREATE OR REPLACE FUNCTION public.is_org_member(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.organization_members
        WHERE organization_id = p_org_id
          AND profile_id = (SELECT auth.uid())
    );
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.organization_members
        WHERE organization_id = p_org_id
          AND profile_id = (SELECT auth.uid())
          AND role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.org_has_no_members(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
    SELECT NOT EXISTS (
        SELECT 1
        FROM public.organization_members
        WHERE organization_id = p_org_id
    );
$$;

REVOKE EXECUTE ON FUNCTION public.is_org_member(UUID) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.is_org_admin(UUID) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.org_has_no_members(UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_org_admin(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.org_has_no_members(UUID) TO authenticated;

-- Safe RPC for joining an organization by invite code without exposing all
-- organizations' invite codes via SELECT RLS.
CREATE OR REPLACE FUNCTION public.join_organization_by_code(p_invite_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_code TEXT := UPPER(TRIM(COALESCE(p_invite_code, '')));
    v_org public.organizations%ROWTYPE;
BEGIN
    IF v_caller_id IS NULL THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Authentication required'
        );
    END IF;

    IF v_code = '' THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Invite code is required'
        );
    END IF;

    SELECT * INTO v_org
    FROM public.organizations
    WHERE UPPER(invite_code) = v_code;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Invite code not found'
        );
    END IF;

    INSERT INTO public.organization_members (organization_id, profile_id, role)
    VALUES (v_org.id, v_caller_id, 'responder')
    ON CONFLICT (organization_id, profile_id) DO NOTHING;

    RETURN jsonb_build_object(
        'success', true,
        'organization_id', v_org.id,
        'organization_name', v_org.name
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.join_organization_by_code(TEXT) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_organization_by_code(TEXT) TO authenticated;

-- Replace all prior overlapping policies on organizations
DROP POLICY IF EXISTS "Users can select organizations they are a member of" ON public.organizations;
DROP POLICY IF EXISTS "Anyone authenticated can view organizations" ON public.organizations;
DROP POLICY IF EXISTS "Authenticated users can create new organizations" ON public.organizations;
DROP POLICY IF EXISTS "Anyone authenticated can insert organizations" ON public.organizations;

CREATE POLICY "Members can view their organizations" ON public.organizations
    FOR SELECT TO authenticated
    USING (public.is_org_member(id));

CREATE POLICY "Authenticated users can create organizations" ON public.organizations
    FOR INSERT TO authenticated
    WITH CHECK (true);

-- Replace all prior overlapping policies on organization_members
DROP POLICY IF EXISTS "Members can select cohort list" ON public.organization_members;
DROP POLICY IF EXISTS "Members can view organization roster" ON public.organization_members;
DROP POLICY IF EXISTS "Users can insert themselves to join an organization" ON public.organization_members;
DROP POLICY IF EXISTS "Anyone authenticated can join organization" ON public.organization_members;
DROP POLICY IF EXISTS "Admins can delete members from organization" ON public.organization_members;
DROP POLICY IF EXISTS "Admins can update roles of members" ON public.organization_members;

CREATE POLICY "Members can view organization roster" ON public.organization_members
    FOR SELECT TO authenticated
    USING (public.is_org_member(organization_id));

-- Direct inserts are limited to the founding admin on an empty org or an existing org admin;
-- joining via invite code must route through public.join_organization_by_code(TEXT).
CREATE POLICY "Authenticated org creator or admin can add members" ON public.organization_members
    FOR INSERT TO authenticated
    WITH CHECK (
        (auth.uid() = profile_id AND role = 'admin' AND public.org_has_no_members(organization_id))
        OR public.is_org_admin(organization_id)
    );

CREATE POLICY "Org admins can update member roles" ON public.organization_members
    FOR UPDATE TO authenticated
    USING (public.is_org_admin(organization_id))
    WITH CHECK (public.is_org_admin(organization_id));

CREATE POLICY "Org admins can delete members" ON public.organization_members
    FOR DELETE TO authenticated
    USING (public.is_org_admin(organization_id));

-- ============================================================
-- 6. Fix Schema Bugs & RPC Execution Grants
-- ============================================================
-- emergency_audit_logs.actor_id previously had NOT NULL + ON DELETE SET NULL,
-- which fails when a referenced auth.users row is deleted.
ALTER TABLE public.emergency_audit_logs
    ALTER COLUMN actor_id DROP NOT NULL;

REVOKE EXECUTE ON FUNCTION public.accept_emergency_v1(UUID) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_emergency_v1(UUID) TO authenticated, service_role;

-- ============================================================
-- 7. Private KYC Documents Storage Bucket & RLS Policies
-- ============================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('kyc_documents', 'kyc_documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Users can upload own KYC documents" ON storage.objects;
CREATE POLICY "Users can upload own KYC documents" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'kyc_documents'
        AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
    );

DROP POLICY IF EXISTS "Users can read own KYC documents" ON storage.objects;
CREATE POLICY "Users can read own KYC documents" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'kyc_documents'
        AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
    );

DROP POLICY IF EXISTS "Admins can read all KYC documents" ON storage.objects;
CREATE POLICY "Admins can read all KYC documents" ON storage.objects
    FOR SELECT TO authenticated
    USING (
        bucket_id = 'kyc_documents'
        AND EXISTS (
            SELECT 1
            FROM public.profiles
            WHERE id = (SELECT auth.uid())
              AND is_admin = true
        )
    );

DROP POLICY IF EXISTS "Users can delete own KYC documents" ON storage.objects;
CREATE POLICY "Users can delete own KYC documents" ON storage.objects
    FOR DELETE TO authenticated
    USING (
        bucket_id = 'kyc_documents'
        AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
    );

-- ============================================================
-- 8. Ensure AI Triage Columns, Attachments Bucket & Realtime
-- ============================================================
ALTER TABLE public.emergencies ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE public.emergencies ADD COLUMN IF NOT EXISTS severity VARCHAR(20) DEFAULT 'medium';
ALTER TABLE public.emergencies ADD COLUMN IF NOT EXISTS ai_analysis JSONB;

INSERT INTO storage.buckets (id, name, public)
VALUES ('emergency_attachments', 'emergency_attachments', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Allow authenticated users to upload emergency images" ON storage.objects;
CREATE POLICY "Allow authenticated users to upload emergency images" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'emergency_attachments'
        AND (storage.foldername(name))[1] = (SELECT auth.uid()::text)
    );

DROP POLICY IF EXISTS "Allow public read access to emergency images" ON storage.objects;
CREATE POLICY "Allow public read access to emergency images" ON storage.objects
    FOR SELECT TO public
    USING (bucket_id = 'emergency_attachments');

DO $$
DECLARE
    v_table TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_table IN ARRAY ARRAY['emergencies', 'profiles', 'messages'] LOOP
            BEGIN
                EXECUTE pg_catalog.format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
            EXCEPTION
                WHEN duplicate_object THEN NULL;
            END;
        END LOOP;
    END IF;
END;
$$;
