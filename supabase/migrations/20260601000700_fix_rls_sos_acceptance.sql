-- Migration to fix RLS on emergency acceptance
-- Resolves the silent block issue when helpers attempt to accept an active SOS

DROP POLICY IF EXISTS "Owner or helper can update emergency status" ON public.emergencies;

CREATE POLICY "Owner or helper can update emergency status" ON public.emergencies
    FOR UPDATE TO authenticated
    USING (
        auth.uid() = user_id OR 
        auth.uid() = helper_id OR 
        (status = 'active' AND helper_id IS NULL)
    )
    WITH CHECK (
        auth.uid() = user_id OR 
        auth.uid() = helper_id
    );
