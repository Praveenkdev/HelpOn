/**
 * HelpOn SOS Module
 * Handles creation, acceptance, and resolution of emergency requests.
 * Includes AI Triage image uploads and client/server-side categorization.
 */
import { getSupabase, getCurrentUser } from './auth.js';
import { getDistanceKm, MAX_EMERGENCY_DISTANCE_KM } from './utils.js';

/**
 * Uploads an emergency image file to the Supabase Storage bucket 'emergency_attachments'
 */
export async function uploadEmergencyPhoto(file) {
    try {
        const client = getSupabase();
        if (!client) throw new Error('Supabase not initialized');

        const user = await getCurrentUser();
        if (!user) throw new Error('Authentication required');

        const fileName = `${user.id}/${Date.now()}_${file.name.replace(/\s+/g, '_')}`;
        
        const { data, error } = await client.storage
            .from('emergency_attachments')
            .upload(fileName, file, {
                cacheControl: '3600',
                upsert: false
            });

        if (error) throw error;

        // Retrieve public URL
        const { data: publicUrlData } = client.storage
            .from('emergency_attachments')
            .getPublicUrl(fileName);

        return publicUrlData.publicUrl;
    } catch (err) {
        console.error('[SOS Upload] Failed:', err);
        return null;
    }
}

/**
 * Creates a new emergency record in the database
 */
export async function createEmergency(type, description, lat, lon, imageUrl = null) {
    try {
        const client = getSupabase();
        if (!client) throw new Error('Supabase not initialized');

        const user = await getCurrentUser();
        if (!user) throw new Error('You must be logged in to send an SOS.');

        // Resolve full_name from the trusted JWT user_metadata (set by Supabase Auth / Google OAuth).
        // This cannot be tampered with client-side. Fall back to email prefix if metadata is missing.
        // Never use localStorage here — it can be overwritten by the user or a malicious script.
        const fullName =
            user.user_metadata?.full_name ||
            user.user_metadata?.name ||       // Google sometimes uses 'name' instead of 'full_name'
            user.email?.split('@')[0] ||
            'User';

        // Ensure profile row exists in @supabase/supabase-js v2 without crashing
        // (Source: https://supabase.com/docs/reference/javascript/upsert).
        const { error: profileError } = await client
            .from('profiles')
            .upsert(
                [{ id: user.id, email: user.email, full_name: fullName }],
                { onConflict: 'id', ignoreDuplicates: true }
            );
        if (profileError) {
            console.warn('[SOS] Profile ensure warning:', profileError.message);
        }

        const { data, error } = await client
            .from('emergencies')
            .insert([{
                user_id: user.id,
                type,
                description,
                latitude: lat,
                longitude: lon,
                status: 'active',
                image_url: imageUrl,
                created_at: new Date().toISOString()
            }])
            .select();

        if (error) throw error;
        
        const emergency = data[0];

        // Trigger AI triage (non-blocking async invocation)
        triggerEmergencyTriage(emergency.id, description, imageUrl);

        return { data: emergency, error: null };
    } catch (err) {
        console.error('SOS Creation Failed:', err);
        return { data: null, error: err };
    }
}

/**
 * Dispatches the emergency record to Supabase Edge Functions for triage,
 * falling back to local client-side keyword heuristics if the function is not deployed.
 */
export async function triggerEmergencyTriage(emergencyId, description, imageUrl) {
    const client = getSupabase();
    if (!client) return;

    try {
        // Try calling Supabase Edge Function
        const { data, error } = await client.functions.invoke('triage-emergency', {
            body: { emergencyId, imageUrl, description }
        });

        if (!error && data && data.success) {
            console.log('[AI Triage] Success:', data.severity);
            return;
        }
        
        if (error) console.warn('[AI Triage] Edge function unavailable, running client fallback...');
    } catch (err) {
        console.warn('[AI Triage] Local fallback trigger due to network:', err);
    }

    // Client-side local fallback simulation
    try {
        let severity = "medium";
        const text = (description || "").toLowerCase();
        
        if (
            text.includes("heart") || 
            text.includes("chest") || 
            text.includes("bleed") || 
            text.includes("fire") || 
            text.includes("unconscious") || 
            text.includes("accident") || 
            text.includes("chok") || 
            text.includes("breath") ||
            text.includes("dying")
        ) {
            severity = "high";
        } else if (
            text.includes("lost") || 
            text.includes("block") || 
            text.includes("dog") || 
            text.includes("cats") ||
            text.includes("flat tire")
        ) {
            severity = "low";
        }

        const aiAnalysis = {
            status: "simulated_client",
            notes: "Fallback keyword heuristics applied client-side."
        };

        await client
            .from('emergencies')
            .update({ severity, ai_analysis: aiAnalysis })
            .eq('id', emergencyId);

        console.log('[AI Triage] Client Fallback Complete. Classified as:', severity);
    } catch (err) {
        console.error('[AI Triage] Client Fallback update failed:', err);
    }
}

const ACCEPT_ERROR_MESSAGES = {
    E_SELF_ASSIGN: 'You cannot accept your own emergency request.',
    E_ALREADY_ACCEPTED: 'This emergency has already been accepted by another responder.',
    E_INVALID_STATE: 'This emergency is no longer active.',
    E_NOT_FOUND: 'Emergency request could not be found.',
    E_UNAUTHORIZED: 'Please log in again to accept this emergency.'
};

export async function acceptEmergency(id) {
    try {
        const client = getSupabase();
        if (!client) throw new Error('Supabase not initialized');

        const user = await getCurrentUser();
        if (!user) throw new Error('Login required');

        // Atomic acceptance via Postgres FOR UPDATE lock
        // (Source: https://supabase.com/docs/reference/javascript/rpc).
        const { data, error } = await client.rpc('accept_emergency_v1', {
            p_emergency_id: id
        });

        if (error) throw error;

        if (!data || data.success !== true) {
            const code = data?.error_code || 'E_UNKNOWN';
            const message = ACCEPT_ERROR_MESSAGES[code] || data?.message || 'Unable to accept emergency.';
            const rpcError = new Error(message);
            rpcError.code = code;
            return { data: null, error: rpcError };
        }

        return { data: data.data ?? data, error: null };
    } catch (err) {
        return { data: null, error: err };
    }
}

export async function resolveEmergency(id) {
    try {
        const client = getSupabase();
        if (!client) throw new Error('Supabase not initialized');

        const user = await getCurrentUser();
        if (!user) throw new Error('Login required');

        // Only allow the assigned helper to resolve the emergency
        const { error } = await client
            .from('emergencies')
            .update({
                status: 'resolved',
                resolved_at: new Date().toISOString()
            })
            .eq('id', id)
            .eq('helper_id', user.id); // Security: only the assigned helper can resolve

        if (error) throw error;
        return { error: null };
    } catch (err) {
        return { error: err };
    }
}

/**
 * Filter emergencies by distance and status
 */
export function filterEmergencies(emergencies, userLat, userLon) {
    return (emergencies || [])
        .map(e => ({
            ...e,
            lat: Number.parseFloat(e.latitude),
            lon: Number.parseFloat(e.longitude)
        }))
        .filter(e => {
            if (!Number.isFinite(e.lat) || !Number.isFinite(e.lon)) return false;
            const distance = getDistanceKm(userLat, userLon, e.lat, e.lon);
            return distance <= MAX_EMERGENCY_DISTANCE_KM;
        });
}
